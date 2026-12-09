import io
import unittest
import zipfile
from unittest.mock import patch

from fastapi import HTTPException
from openpyxl import Workbook
from pptx import Presentation
from pptx.util import Inches

from app.services.documents import _extract


class DocumentExtractionTests(unittest.TestCase):
    def test_extracts_pptx_slides(self):
        presentation = Presentation()
        slide = presentation.slides.add_slide(presentation.slide_layouts[6])
        textbox = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(4), Inches(1))
        textbox.text = "Lecture slide"
        data = io.BytesIO()
        presentation.save(data)

        self.assertEqual(_extract("slides.pptx", data.getvalue()), [(1, "Lecture slide")])

    def test_extracts_xlsx_worksheets(self):
        workbook = Workbook()
        workbook.active.title = "Week 1"
        workbook.active.append(["Topic", "Hours"])
        workbook.active.append(["Networks", 3])
        workbook.create_sheet("Week 2").append(["Security"])
        data = io.BytesIO()
        workbook.save(data)

        self.assertEqual(
            _extract("schedule.xlsx", data.getvalue()),
            [(1, "Topic\tHours\nNetworks\t3"), (2, "Security")],
        )

    def test_extracts_csv_html_rtf_and_notebook_text(self):
        self.assertEqual(_extract("data.csv", b"name,count\nalpha,2"), [(1, "name\tcount\nalpha\t2")])
        self.assertEqual(
            _extract("page.html", b"<h1>Title</h1><script>hidden()</script><p>Body</p>"),
            [(1, "Title\nBody")],
        )
        self.assertEqual(_extract("notes.rtf", br"{\rtf1 Hello \b world\b0}"), [(1, "Hello world")])
        self.assertEqual(
            _extract("lesson.ipynb", b'{"cells":[{"cell_type":"markdown","source":["First\\n","Second"]}]}'),
            [(1, "First\nSecond")],
        )

    def test_extracts_opendocument_content(self):
        def packaged(content):
            data = io.BytesIO()
            with zipfile.ZipFile(data, "w") as archive:
                archive.writestr("content.xml", content)
            return data.getvalue()

        content = (
            b'<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" '
            b'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" '
            b'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" '
            b'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0">'
            b'<office:body><office:text><text:p>OpenDocument notes</text:p></office:text></office:body>'
            b'</office:document-content>'
        )

        self.assertEqual(_extract("notes.odt", packaged(content)), [(1, "OpenDocument notes")])
        self.assertEqual(
            _extract(
                "notes.ods",
                packaged(content.replace(
                    b"<office:text><text:p>OpenDocument notes</text:p></office:text>",
                    b'<office:spreadsheet><table:table><table:table-row><table:table-cell>'
                    b"<text:p>Sheet cell</text:p></table:table-cell></table:table-row></table:table>"
                    b"</office:spreadsheet>",
                )),
            ),
            [(1, "Sheet cell")],
        )
        self.assertEqual(
            _extract(
                "slides.odp",
                packaged(content.replace(
                    b"<office:text><text:p>OpenDocument notes</text:p></office:text>",
                    b"<office:presentation><draw:page><text:p>Slide text</text:p></draw:page></office:presentation>",
                )),
            ),
            [(1, "Slide text")],
        )

    def test_legacy_office_formats_report_missing_libreoffice(self):
        with patch("app.services.documents._find_libreoffice", return_value=None):
            for file_name in ("legacy.ppt", "legacy.doc"):
                with self.subTest(file_name=file_name):
                    with self.assertRaises(HTTPException) as error:
                        _extract(file_name, b"not a real Office file")

                    self.assertEqual(error.exception.status_code, 503)

    def test_rejects_unsupported_and_invalid_text(self):
        with self.assertRaises(HTTPException) as unsupported:
            _extract("archive.exe", b"binary")
        self.assertEqual(unsupported.exception.status_code, 415)

        with self.assertRaises(HTTPException) as invalid_text:
            _extract("source.py", b"\xff")
        self.assertEqual(invalid_text.exception.status_code, 422)


if __name__ == "__main__":
    unittest.main()
