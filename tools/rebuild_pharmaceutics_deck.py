#!/usr/bin/env python3
"""Rebuild the GitHub Pages pharmaceutics deck from a two-column Goodnotes PDF."""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

import fitz
import numpy as np
from PIL import Image


DECK_SLUG = "15-db8700e3"
DECK_TITLE = "제제학 · 생물약제학 · 약물동태학"
PAGE_COUNT = 98
FIRST_CONTENT_PAGE = 3
RENDER_SCALE = 2.4
LANG = "kor+eng"
TEAL_MIN_SCORE = 600
MIN_ROW_HEIGHT = 28
CHAPTER_RANGES = (
    (3, 8, "제1장 분립체 일반이론"),
    (9, 13, "제2장 산제, 과립제, 캡슐제, 환제"),
    (14, 20, "제3장 정제"),
    (21, 27, "제4장 코팅"),
    (28, 35, "제5장 유제/현탁제, 에어로솔제 및 기타 분산제제, 액상 및 추출제제"),
    (36, 43, "제6장 연고/크림제/겔제, 좌제 및 기타 반고형제제"),
    (44, 50, "제7장 주사제, 점안제 및 기타 멸균제제"),
    (51, 56, "제8장 제제설계"),
    (57, 63, "제9장 약물전달시스템"),
    (64, 69, "제10장 생명공학·생물의약품"),
    (70, 78, "제11장 약물의 흡수"),
    (79, 88, "제12장 약물의 체내 분포, 대사, 배설"),
    (89, 98, "제13장 약동학"),
)
@dataclass(frozen=True)
class Table:
    left: int
    divider: int
    right: int
    boundaries: tuple[int, ...]
    title_end: int | None


def run(command: list[str], *, text: bool = False) -> subprocess.CompletedProcess:
    return subprocess.run(
        command,
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=text,
        encoding="utf-8" if text else None,
        errors="replace" if text else None,
    )


def find_tesseract() -> str:
    path = shutil.which("tesseract")
    if not path:
        raise RuntimeError("Tesseract is required. Install it with Korean (kor) language data.")
    return path


def detect_table(image: Image.Image) -> Table:
    pixels = np.asarray(image.convert("RGB"))
    red, green, blue = pixels[:, :, 0], pixels[:, :, 1], pixels[:, :, 2]
    teal = (red < 205) & (green > 145) & (blue > 145) & ((green - red) > 18) & ((blue - red) > 18)
    height, width = teal.shape
    vertical_scores = teal.sum(axis=0)

    def peak(low: float, high: float, fallback: float, *, required: bool = False) -> int:
        start, end = int(low * width), int(high * width)
        position = start + int(np.argmax(vertical_scores[start:end]))
        if vertical_scores[position] < max(60, int(height * 0.18)):
            if required:
                raise ValueError("Could not locate the question/answer divider.")
            return round(width * fallback)
        return position

    left = peak(0.02, 0.20, 0.052)
    divider = peak(0.38, 0.64, 0.513, required=True)
    right = peak(0.80, 0.99, 0.947)
    horizontal_scores = teal[:, left : right + 1].sum(axis=1)
    line_threshold = max(TEAL_MIN_SCORE, int((right - left) * 0.70))
    candidates = np.flatnonzero(horizontal_scores >= line_threshold)
    groups: list[list[int]] = []
    for y in candidates:
        if not groups or y > groups[-1][-1] + 1:
            groups.append([int(y)])
        else:
            groups[-1].append(int(y))

    boundaries: list[int] = [0]
    title_end: int | None = None
    for group in groups:
        # The header is a filled teal band; use both edges. Thin rules use their midpoint.
        if len(group) >= 4:
            boundaries.extend((group[0], group[-1]))
            if title_end is None and group[0] > 0:
                title_end = group[0]
        else:
            boundaries.append(group[len(group) // 2])
    boundaries.append(height)
    boundaries = sorted(set(max(0, min(height, value)) for value in boundaries))
    return Table(left, divider, right, tuple(boundaries), title_end)


def ocr_cell_text(image: Image.Image, tesseract: str) -> str:
    image_path = Path.cwd() / f"question-cell-ocr-{uuid4().hex}.png"
    image.save(image_path, format="PNG")
    try:
        result = run([tesseract, str(image_path), "stdout", "-l", LANG, "--psm", "6"], text=True)
    finally:
        image_path.unlink(missing_ok=True)
    return result.stdout.strip()


def ocr_marker(answer_crop: Image.Image, tesseract: str) -> str | None:
    marker = answer_crop.crop((0, min(3, answer_crop.height), min(66, answer_crop.width), min(38, answer_crop.height)))
    if marker.width <= 0 or marker.height <= 0:
        return None
    marker = marker.resize((marker.width * 8, marker.height * 8), Image.Resampling.LANCZOS)
    image_path = Path.cwd() / f"question-marker-ocr-{uuid4().hex}.png"
    marker.save(image_path, format="PNG")
    try:
        result = run(
            [tesseract, str(image_path), "stdout", "-l", "eng", "--psm", "7", "-c", "tessedit_char_whitelist=OX0x()"],
            text=True,
        )
    finally:
        image_path.unlink(missing_ok=True)
    found = re.search(r"\(\s*([OX0x])\s*\)", result.stdout, re.IGNORECASE)
    if not found:
        return None
    return "O" if found.group(1).upper() in {"O", "0"} else "X"


def question_number(text: str) -> int | None:
    match = re.match(r"\s*(\d{1,3})\s*[.．)、]", text)
    if not match:
        return None
    return int(match.group(1))


def chapter_for_page(page_number: int) -> str | None:
    return next((title for start, end, title in CHAPTER_RANGES if start <= page_number <= end), None)


def remove_question_number(text: str) -> str:
    return re.sub(r"^\s*\d{1,3}\s*[.．)、]\s*", "", text, count=1).strip()


def make_key(page_number: int, number: int, row_index: int, stem: str) -> str:
    normalized = re.sub(r"\s+", "", stem).lower()
    digest = hashlib.sha1(f"{DECK_SLUG}|{page_number}|{number}|{row_index}|{normalized}".encode("utf-8")).hexdigest()[:16]
    return digest


def render_pdf_page(document: fitz.Document, page_number: int) -> Image.Image:
    page = document[page_number - 1]
    pixmap = page.get_pixmap(matrix=fitz.Matrix(RENDER_SCALE, RENDER_SCALE), alpha=False)
    return Image.frombytes("RGB", (pixmap.width, pixmap.height), pixmap.samples)


def save_page_crop(image: Image.Image, path: Path) -> None:
    image.save(path, format="WEBP", quality=86, method=6)


def extract_deck(pdf_path: Path, data_path: Path, previews_dir: Path) -> tuple[int, list[str]]:
    data = json.loads(data_path.read_text(encoding="utf-8"))
    old_deck = next((deck for deck in data["decks"] if deck.get("slug") == DECK_SLUG), None)
    if old_deck is None:
        raise ValueError(f"Could not find deck slug {DECK_SLUG} in {data_path}.")

    tesseract = find_tesseract()
    previews_dir.mkdir(parents=True, exist_ok=True)

    questions: list[dict] = []
    skipped_pages: list[str] = []
    chapter = ""
    last_question_number = 0
    document = fitz.open(pdf_path)
    if document.page_count != PAGE_COUNT:
        document.close()
        raise ValueError(f"Expected {PAGE_COUNT} source pages but found {document.page_count}.")

    try:
        with ThreadPoolExecutor(max_workers=6) as ocr_pool:
            for pdf_page_number in range(FIRST_CONTENT_PAGE, PAGE_COUNT + 1):
                image = render_pdf_page(document, pdf_page_number)
                try:
                    table = detect_table(image)
                except ValueError as error:
                    raise ValueError(f"PDF page {pdf_page_number}: {error}") from error

                mapped_chapter = chapter_for_page(pdf_page_number)
                if mapped_chapter and mapped_chapter != chapter:
                    chapter = mapped_chapter
                    last_question_number = 0

                height = image.height
                table_top = table.title_end or 0
                table_bottom = max((value for value in table.boundaries if value < height - 10), default=height)
                page_image = image.crop((table.left, table_top, table.right, table_bottom))
                page_image_name = f"page-{pdf_page_number:02d}.webp"
                page_image_path = previews_dir / page_image_name
                if not page_image_path.exists():
                    page_image.save(page_image_path, format="WEBP", quality=86, method=6)
                row_cells: list[tuple[int, int, int, Image.Image, Image.Image]] = []
                for row_index, (top, bottom) in enumerate(zip(table.boundaries, table.boundaries[1:])):
                    if bottom - top < MIN_ROW_HEIGHT:
                        continue
                    crop_top, crop_bottom = max(0, top + 2), min(height, bottom - 2)
                    question_crop = image.crop((table.left + 4, crop_top, table.divider - 4, crop_bottom))
                    answer_crop = image.crop((table.divider + 4, crop_top, table.right - 4, crop_bottom))
                    if question_crop.height <= 0 or answer_crop.height <= 0:
                        continue
                    row_cells.append((row_index, top, bottom, question_crop, answer_crop))
                if not row_cells:
                    skipped_pages.append(f"PDF page {pdf_page_number}: no table rows found")
                    continue

                ocr_futures = [
                    (ocr_pool.submit(ocr_cell_text, question_crop, tesseract), ocr_pool.submit(ocr_marker, answer_crop, tesseract))
                    for _, _, _, question_crop, answer_crop in row_cells
                ]
                page_questions: list[dict] = []
                for (row_index, top, bottom, question_crop, answer_crop), (q_future, a_future) in zip(row_cells, ocr_futures):
                    q_text = q_future.result()
                    key_answer = a_future.result()
                    if table.title_end and row_index == 0:
                        continue
                    number = question_number(q_text)
                    if not q_text:
                        continue
                    if number is None or number == 0:
                        if re.search(r"제\s*\d+\s*장|단답형|OX형|정답\s*및\s*해설", q_text, re.IGNORECASE):
                            continue
                        if len(re.sub(r"\s+", "", q_text)) < 8:
                            continue
                        number = last_question_number + 1 if last_question_number else 1

                    stem = remove_question_number(q_text)
                    key = make_key(pdf_page_number, number, row_index, stem)
                    crop_top, crop_bottom = max(0, top + 2), min(height, bottom - 2)
                    crop_y = crop_top - table_top
                    crop_height = crop_bottom - crop_top
                    question_box = {
                        "x": 4,
                        "y": crop_y,
                        "width": table.divider - table.left - 8,
                        "height": crop_height,
                        "page_width": page_image.width,
                        "page_height": page_image.height,
                    }
                    answer_box = {
                        "x": table.divider - table.left + 4,
                        "y": crop_y,
                        "width": table.right - table.divider - 8,
                        "height": crop_height,
                        "page_width": page_image.width,
                        "page_height": page_image.height,
                    }

                    is_true_false = key_answer is not None
                    page_questions.append(
                        {
                            "id": len(questions) + len(page_questions) + 1,
                            "key": key,
                            "number": number,
                            "page_number": pdf_page_number,
                            "chapter": chapter or "제제학·생물약제학·약물동태학",
                            "question_kind": "true_false" if is_true_false else "short_answer",
                            "stem": stem,
                            "answer_text": key_answer or "",
                            "explanation_text": "",
                            "choices": [{"index": 1, "text": "O"}, {"index": 2, "text": "X"}] if is_true_false else [],
                            "correct_index": 1 if key_answer == "O" else 2 if key_answer == "X" else None,
                            "correct_indices": None,
                            "correct_text": key_answer or "",
                            "manual_reviewed": False,
                            "preview_src": f"./previews/pharmaceutics/{page_image_name}",
                            "preview_box": question_box,
                            "answer_image_src": f"./previews/pharmaceutics/{page_image_name}",
                            "answer_image_box": answer_box,
                        }
                    )
                    last_question_number = number

                if not page_questions:
                    skipped_pages.append(f"PDF page {pdf_page_number}: no numbered question rows found")
                    continue
                questions.extend(page_questions)
                print(f"page {pdf_page_number}: {len(page_questions)} rows ({chapter or 'chapter unknown'})")
    finally:
        document.close()

    if not questions:
        raise RuntimeError("No questions were extracted; the existing deck was left unchanged.")

    old_deck.update(
        {
            "title": DECK_TITLE,
            "page_count": PAGE_COUNT,
            "question_count": len(questions),
            "approved_count": len(questions),
            "questions": questions,
        }
    )
    data_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return len(questions), skipped_pages


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path, help="98-page source PDF")
    parser.add_argument("--data", type=Path, default=Path("docs/data/app-data.json"))
    parser.add_argument("--previews", type=Path, default=Path("docs/previews/pharmaceutics"))
    args = parser.parse_args()
    count, skipped = extract_deck(args.pdf.resolve(), args.data, args.previews)
    print(f"Rebuilt {count} questions in deck {DECK_SLUG}.")
    if skipped:
        print("Pages needing inspection:")
        for page in skipped:
            print(f"- {page}")


if __name__ == "__main__":
    main()
