from __future__ import annotations

import csv
import io
import json
import logging
import mimetypes
import os
import re
import shutil
import subprocess
import tempfile
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from typing import Iterable
from xml.etree import ElementTree

import fitz
import openpyxl
import pytesseract
import xlrd
from PIL import Image
from pptx import Presentation
from docx import Document as WordDocument
from fastapi import HTTPException
from pypdf import PdfReader
from striprtf.striprtf import rtf_to_text

logger = logging.getLogger("z_top.documents")
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"}
TEXT_EXTENSIONS = {
    ".adoc", ".bat", ".c", ".cc", ".cfg", ".conf", ".cpp", ".cs", ".css",
    ".go", ".h", ".ini", ".java", ".js", ".jsx", ".log", ".md", ".php",
    ".properties", ".py", ".rb", ".rs", ".sass", ".scss", ".sh", ".sql",
    ".tex", ".toml", ".ts", ".tsx", ".txt", ".xml", ".yaml", ".yml",
    ".ps1", ".rst", ".less", ".json", ".ipynb",
}
SUPPORTED_DOCUMENT_EXTENSIONS = IMAGE_EXTENSIONS | TEXT_EXTENSIONS | {
    ".pdf", ".doc", ".docx", ".pptx", ".ppt", ".xlsx", ".xls", ".csv", ".odt",
    ".odp", ".ods", ".html", ".htm", ".rtf",
}
DOCUMENT_CONTENT_TYPES = {
    extension: mimetypes.guess_type(f"document{extension}")[0] or "text/plain"
    for extension in SUPPORTED_DOCUMENT_EXTENSIONS
}
DOCUMENT_CONTENT_TYPES.update({
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".csv": "text/csv",
    ".html": "text/html",
    ".htm": "text/html",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".xls": "application/vnd.ms-excel",
    ".ppt": "application/vnd.ms-powerpoint",
    ".odt": "application/vnd.oasis.opendocument.text",
    ".odp": "application/vnd.oasis.opendocument.presentation",
    ".ods": "application/vnd.oasis.opendocument.spreadsheet",
    ".rtf": "application/rtf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
})


def _extract(file_name: str, data: bytes) -> list[tuple[int, str]]:
    suffix = Path(file_name).suffix.lower()
    if suffix in IMAGE_EXTENSIONS:
        return [(1, _ocr_image(data))]
    if suffix == ".pdf":
        reader = PdfReader(io.BytesIO(data))
        pages: list[tuple[int, str]] = []
        pdf = fitz.open(stream=data, filetype="pdf")
        for index, page in enumerate(reader.pages):
            text = page.extract_text() or ""
            if not text.strip():
                rendered = pdf[index].get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False).tobytes("png")
                text = _ocr_image(rendered)
            pages.append((index + 1, text))
        pdf.close()
        return pages
    if suffix in {".doc", ".docx"}:
        if suffix == ".doc":
            data = _convert_legacy_office(suffix, ".docx", data)
        document = WordDocument(io.BytesIO(data))
        return [(1, "\n".join(p.text for p in document.paragraphs))]
    if suffix in {".pptx", ".ppt"}:
        return _extract_powerpoint(suffix, data)
    if suffix in {".xlsx", ".xls"}:
        return _extract_spreadsheet(suffix, data)
    if suffix == ".csv":
        rows = csv.reader(io.StringIO(_decode_text(data)))
        return [(1, "\n".join("\t".join(row) for row in rows))]
    if suffix in {".odt", ".odp", ".ods"}:
        return _extract_opendocument(suffix, data)
    if suffix in {".html", ".htm"}:
        parser = _HTMLTextParser()
        parser.feed(_decode_text(data))
        return [(1, parser.text())]
    if suffix == ".rtf":
        return [(1, rtf_to_text(_decode_text(data)))]
    if suffix == ".ipynb":
        try:
            notebook = json.loads(_decode_text(data))
        except json.JSONDecodeError as error:
            raise HTTPException(status_code=422, detail="The notebook file could not be read") from error
        cells = [
            "".join(cell.get("source", [])) if isinstance(cell.get("source"), list) else cell.get("source", "")
            for cell in notebook.get("cells", [])
            if cell.get("cell_type") in {"markdown", "code"}
        ]
        return [(1, "\n".join(cells))]
    if suffix in TEXT_EXTENSIONS:
        return [(1, _decode_text(data))]
    raise HTTPException(status_code=415, detail="This file type is not supported for text extraction")


def _extract_powerpoint(suffix: str, data: bytes) -> list[tuple[int, str]]:
    if suffix == ".ppt":
        data = _convert_legacy_office(suffix, ".pptx", data)
    return _extract_pptx(data)


def _find_libreoffice() -> str | None:
    converter = shutil.which("soffice") or shutil.which("libreoffice")
    if converter is not None:
        return converter
    for program_files in (os.getenv("PROGRAMFILES", ""), os.getenv("PROGRAMFILES(X86)", "")):
        candidate = Path(program_files) / "LibreOffice" / "program" / "soffice.exe"
        if candidate.is_file():
            return str(candidate)
    return None


def _convert_legacy_office(suffix: str, target_suffix: str, data: bytes) -> bytes:
    converter = _find_libreoffice()
    if converter is None:
        raise HTTPException(
            status_code=503,
            detail=f"Legacy {suffix} extraction requires LibreOffice. Install it or convert the file to a modern Office format.",
        )
    with tempfile.TemporaryDirectory() as temporary_directory:
        source = Path(temporary_directory) / f"document{suffix}"
        source.write_bytes(data)
        try:
            result = subprocess.run(
                [converter, "--headless", "--convert-to", target_suffix.lstrip("."), "--outdir", temporary_directory, str(source)],
                capture_output=True,
                text=True,
                timeout=60,
                check=False,
            )
        except subprocess.TimeoutExpired as error:
            raise HTTPException(status_code=422, detail=f"The {suffix} file could not be read") from error
        converted = Path(temporary_directory) / f"document{target_suffix}"
        if result.returncode != 0 or not converted.is_file():
            logger.error("LibreOffice could not convert a %s file: %s", suffix, result.stderr.strip())
            raise HTTPException(status_code=422, detail=f"The {suffix} file could not be read")
        return converted.read_bytes()


def _extract_pptx(data: bytes) -> list[tuple[int, str]]:
    presentation = Presentation(io.BytesIO(data))
    pages: list[tuple[int, str]] = []
    for slide_number, slide in enumerate(presentation.slides, start=1):
        fragments: list[str] = []
        for shape in slide.shapes:
            if shape.has_text_frame and shape.text.strip():
                fragments.append(shape.text.strip())
            if shape.has_table:
                fragments.extend(
                    cell.text.strip()
                    for row in shape.table.rows
                    for cell in row.cells
                    if cell.text.strip()
                )
        pages.append((slide_number, "\n".join(fragments)))
    return pages


def _extract_spreadsheet(suffix: str, data: bytes) -> list[tuple[int, str]]:
    if suffix == ".xlsx":
        workbook = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        try:
            return [
                (sheet_number, _rows_to_text(sheet.iter_rows(values_only=True)))
                for sheet_number, sheet in enumerate(workbook.worksheets, start=1)
            ]
        finally:
            workbook.close()
    workbook = xlrd.open_workbook(file_contents=data, on_demand=True)
    try:
        return [
            (sheet_number, _rows_to_text(sheet.row_values(row) for row in range(sheet.nrows)))
            for sheet_number, sheet in enumerate(workbook.sheets(), start=1)
        ]
    finally:
        workbook.release_resources()


def _rows_to_text(rows: Iterable[Iterable[object | None]]) -> str:
    return "\n".join(
        "\t".join("" if value is None else str(value) for value in row).rstrip()
        for row in rows
    )


def _extract_opendocument(suffix: str, data: bytes) -> list[tuple[int, str]]:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            content = ElementTree.fromstring(archive.read("content.xml"))
    except (KeyError, zipfile.BadZipFile, ElementTree.ParseError) as error:
        raise HTTPException(status_code=422, detail="The OpenDocument file could not be read") from error

    text_namespace = "{urn:oasis:names:tc:opendocument:xmlns:text:1.0}"
    table_namespace = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
    drawing_namespace = "{urn:oasis:names:tc:opendocument:xmlns:drawing:1.0}"
    if suffix == ".ods":
        sheets = content.findall(f".//{table_namespace}table")
        return [
            (sheet_number, _odf_text(sheet, text_namespace))
            for sheet_number, sheet in enumerate(sheets, start=1)
        ]
    if suffix == ".odp":
        slides = content.findall(f".//{drawing_namespace}page")
        return [
            (slide_number, _odf_text(slide, text_namespace))
            for slide_number, slide in enumerate(slides, start=1)
        ]
    return [(1, _odf_text(content, text_namespace))]


def _odf_text(element: ElementTree.Element, text_namespace: str) -> str:
    paragraphs = [
        " ".join(_odf_element_text(paragraph, text_namespace).split())
        for paragraph in element.iter()
        if paragraph.tag in {f"{text_namespace}p", f"{text_namespace}h"}
    ]
    return "\n".join(text for text in paragraphs if text)


def _odf_element_text(element: ElementTree.Element, text_namespace: str) -> str:
    parts = [element.text or ""]
    for child in element:
        if child.tag == f"{text_namespace}s":
            parts.append(" ")
        elif child.tag == f"{text_namespace}tab":
            parts.append("\t")
        elif child.tag == f"{text_namespace}line-break":
            parts.append("\n")
        else:
            parts.append(_odf_element_text(child, text_namespace))
        parts.append(child.tail or "")
    return "".join(parts)


def _decode_text(data: bytes) -> str:
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise HTTPException(status_code=422, detail="The file is not valid UTF-8 text") from error


class _HTMLTextParser(HTMLParser):
    _BLOCK_TAGS = {
        "address", "article", "aside", "blockquote", "br", "dd", "div", "dl",
        "dt", "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2",
        "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol",
        "p", "pre", "section", "table", "tr", "ul",
    }

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._parts: list[str] = []
        self._ignored_tags: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style", "noscript", "template"}:
            self._ignored_tags.append(tag)
        elif not self._ignored_tags and tag in self._BLOCK_TAGS:
            self._parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if self._ignored_tags:
            if tag == self._ignored_tags[-1]:
                self._ignored_tags.pop()
        elif tag in self._BLOCK_TAGS:
            self._parts.append("\n")

    def handle_data(self, data: str) -> None:
        if not self._ignored_tags:
            self._parts.append(data)

    def text(self) -> str:
        return re.sub(r"\n+", "\n", "".join(self._parts)).strip()


def _ocr_image(data: bytes) -> str:
    executable = shutil.which("tesseract")
    if executable is None:
        for candidate in (
            Path(os.getenv("PROGRAMFILES", "")) / "Tesseract-OCR" / "tesseract.exe",
            Path(os.getenv("PROGRAMFILES(X86)", "")) / "Tesseract-OCR" / "tesseract.exe",
        ):
            if candidate.exists():
                executable = str(candidate)
                break
    if executable is None:
        raise HTTPException(
            status_code=503,
            detail="OCR is not installed. Install Tesseract OCR, then restart the backend.",
        )
    pytesseract.pytesseract.tesseract_cmd = executable
    try:
        with Image.open(io.BytesIO(data)) as image:
            return pytesseract.image_to_string(image).strip()
    except Exception as error:
        logger.exception("OCR failed")
        raise HTTPException(status_code=422, detail="The image could not be read by OCR") from error


def _chunks(pages: list[tuple[int, str]]) -> list[tuple[int, str]]:
    result: list[tuple[int, str]] = []
    for page, text in pages:
        clean = re.sub(r"\s+", " ", text).strip()
        start = 0
        while start < len(clean):
            end = min(start + 1000, len(clean))
            result.append((page, clean[start:end]))
            if end == len(clean):
                break
            start = max(start + 1, end - 200)
    return result
