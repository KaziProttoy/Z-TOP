import json
import unittest

from fastapi import HTTPException
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from unittest.mock import patch

from app.main import (
    _sentences,
    _study_source_chunks,
    _valid_cards,
    _valid_quiz_questions,
    _valid_takeaways,
    dashboard,
    delete_study_material,
    generate_flashcards,
    generate_quiz,
    generate_summary,
    list_all_study_materials,
    list_study_materials,
    submit_quiz,
)
from app.models import Base, Course, CourseDocument, FlashcardDeck, Quiz, User
from app.schemas import QuizSubmission, StudySourcesInput


class StudyMaterialTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine)
        self.user = User(
            email="student@example.com",
            name="Student",
            password_salt="salt",
            password_hash="hash",
        )
        self.db.add(self.user)
        self.db.flush()
        self.course = Course(owner_id=self.user.id, code="BIO101", title="Biology")
        self.db.add(self.course)
        self.db.flush()
        notes = (
            "Photosynthesis converts light energy into chemical energy in green plants. "
            "Chlorophyll absorbs sunlight and helps power the process of making glucose. "
            "Plants release oxygen as a byproduct during photosynthesis. "
            "Plant roots absorb water from soil, which is transported to leaves for photosynthesis. "
            "Carbon dioxide enters leaves through tiny pores called stomata for photosynthesis. "
            "Light intensity can increase the rate of photosynthesis when other resources are available. "
            "The Calvin cycle uses energy carriers to build sugar molecules from carbon dioxide. "
            "Glucose produced during photosynthesis can be used for respiration or stored as starch. "
            "Temperature affects photosynthesis because its chemical reactions depend on enzymes. "
            "When light or carbon dioxide is limited, the rate of photosynthesis can decrease."
        )
        self.document = CourseDocument(
            course_id=self.course.id,
            file_name="biology.txt",
            content=notes,
            pages_json=json.dumps([[1, notes]]),
        )
        self.db.add(self.document)
        self.db.commit()

    def tearDown(self):
        self.db.close()
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def test_generated_study_materials_persist_and_can_be_deleted(self):
        payload = StudySourcesInput(document_ids=[self.document.id])
        with patch("app.main.ai.groq_ready", return_value=False):
            flashcards = generate_flashcards(
                self.course.id, payload, self.user, self.db
            )
            quiz = generate_quiz(self.course.id, payload, self.user, self.db)
            summary = generate_summary(self.course.id, payload, self.user, self.db)

        materials = list_study_materials(self.course.id, self.user, self.db)
        self.assertEqual(
            {material["kind"] for material in materials},
            {"flashcards", "quiz", "summary"},
        )
        self.assertEqual(
            {
                (flashcards["kind"], flashcards["id"]),
                (quiz["kind"], quiz["id"]),
                (summary["kind"], summary["id"]),
            },
            {(material["kind"], material["id"]) for material in materials},
        )
        self.assertEqual(len(flashcards["cards"]), 10)
        self.assertEqual(len(quiz["questions"]), 10)
        self.assertEqual(
            len({question["question"] for question in quiz["questions"]}),
            len(quiz["questions"]),
        )
        self.assertEqual(
            [question["correctIndex"] for question in quiz["questions"]],
            [index % 4 for index in range(10)],
        )
        self.assertIsNotNone(self.db.get(Quiz, quiz["id"]))
        self.assertIsNotNone(self.db.get(FlashcardDeck, flashcards["id"]))
        self.assertIsNotNone(self.db.get(FlashcardDeck, summary["id"]))

        answers = [question["correctIndex"] for question in quiz["questions"]]
        answers[0] = (answers[0] + 1) % len(quiz["questions"][0]["options"])
        result = submit_quiz(
            quiz["id"],
            QuizSubmission(answers=answers),
            self.user,
            self.db,
        )
        self.assertEqual(result["score"], 90)
        self.assertEqual(result["answers"], answers)
        self.db.expire_all()
        saved_quiz = next(
            material
            for material in list_study_materials(self.course.id, self.user, self.db)
            if material["id"] == quiz["id"]
        )
        self.assertEqual(saved_quiz["score"], 90)
        self.assertEqual(saved_quiz["result"], result)
        self.assertEqual(self.db.get(Quiz, quiz["id"]).result_json, json.dumps(result))

        self.assertEqual(
            delete_study_material(
                self.course.id, "summary", summary["id"], self.user, self.db
            ),
            {"deleted": True},
        )
        self.assertNotIn(
            ("summary", summary["id"]),
            {
                (material["kind"], material["id"])
                for material in list_study_materials(self.course.id, self.user, self.db)
            },
        )
        remaining = list_study_materials(self.course.id, self.user, self.db)
        self.assertEqual(
            {(material["kind"], material["id"]) for material in remaining},
            {("flashcards", flashcards["id"]), ("quiz", quiz["id"])},
        )

    def test_users_cannot_read_or_delete_another_users_study_materials(self):
        with patch("app.main.ai.groq_ready", return_value=False):
            flashcards = generate_flashcards(
                self.course.id,
                StudySourcesInput(document_ids=[self.document.id]),
                self.user,
                self.db,
            )
        other_user = User(
            email="other@example.com",
            name="Other",
            password_salt="salt",
            password_hash="hash",
        )
        self.db.add(other_user)
        self.db.commit()

        with self.assertRaises(HTTPException) as read_error:
            list_study_materials(self.course.id, other_user, self.db)
        self.assertEqual(read_error.exception.status_code, 404)

        with self.assertRaises(HTTPException) as delete_error:
            delete_study_material(
                self.course.id, "flashcards", flashcards["id"], other_user, self.db
            )
        self.assertEqual(delete_error.exception.status_code, 404)

    def test_global_study_history_includes_all_owned_courses_only(self):
        second_course = Course(
            owner_id=self.user.id,
            code="BIO202",
            title="Advanced Biology",
        )
        other_user = User(
            email="other@example.com",
            name="Other",
            password_salt="salt",
            password_hash="hash",
        )
        self.db.add_all([second_course, other_user])
        self.db.flush()
        other_course = Course(
            owner_id=other_user.id,
            code="CHEM101",
            title="Chemistry",
        )
        self.db.add_all([
            FlashcardDeck(
                course_id=self.course.id,
                topic="Biology cards",
                cards_json="[]",
                kind="flashcards",
            ),
            FlashcardDeck(
                course_id=second_course.id,
                topic="Advanced takeaways",
                cards_json="[]",
                kind="summary",
            ),
            Quiz(
                course_id=second_course.id,
                title="Advanced quiz",
                questions_json="[]",
            ),
            other_course,
        ])
        self.db.flush()
        self.db.add(
            Quiz(
                course_id=other_course.id,
                title="Private quiz",
                questions_json="[]",
            )
        )
        self.db.commit()

        materials = list_all_study_materials(self.user, self.db)

        self.assertEqual(
            {(item["kind"], item["title"]) for item in materials},
            {
                ("flashcards", "Biology cards"),
                ("summary", "Advanced takeaways"),
                ("quiz", "Advanced quiz"),
            },
        )
        self.assertEqual({item["courseId"] for item in materials}, {
            self.course.id,
            second_course.id,
        })
        advanced_materials = [
            item for item in materials if item["courseId"] == second_course.id
        ]
        self.assertTrue(all(item["courseCode"] == "BIO202" for item in advanced_materials))
        self.assertTrue(all(item["courseTitle"] == "Advanced Biology" for item in advanced_materials))

    def test_delete_study_material_removes_only_the_selected_set(self):
        flashcards = FlashcardDeck(
            course_id=self.course.id,
            topic="Old flashcards",
            cards_json="[]",
            kind="flashcards",
        )
        summary = FlashcardDeck(
            course_id=self.course.id,
            topic="Old takeaways",
            cards_json="[]",
            kind="summary",
        )
        quiz = Quiz(course_id=self.course.id, title="Old quiz", questions_json="[]")
        self.db.add_all([flashcards, summary, quiz])
        self.db.commit()

        result = delete_study_material(
            self.course.id, "flashcards", flashcards.id, self.user, self.db
        )

        self.assertEqual(result, {"deleted": True})
        remaining = list_study_materials(self.course.id, self.user, self.db)
        self.assertEqual({material["kind"] for material in remaining}, {"summary", "quiz"})
        self.assertIsNotNone(self.db.get(CourseDocument, self.document.id))

    def test_offline_regeneration_varies_prompts_and_keeps_takeaways(self):
        payload = StudySourcesInput(document_ids=[self.document.id])
        with patch("app.main.ai.groq_ready", return_value=False):
            first_flashcards = generate_flashcards(
                self.course.id, payload, self.user, self.db
            )
            second_flashcards = generate_flashcards(
                self.course.id, payload, self.user, self.db
            )
            first_quiz = generate_quiz(self.course.id, payload, self.user, self.db)
            second_quiz = generate_quiz(self.course.id, payload, self.user, self.db)
            first_summary = generate_summary(self.course.id, payload, self.user, self.db)
            second_summary = generate_summary(self.course.id, payload, self.user, self.db)

        self.assertEqual(len(first_flashcards["cards"]), 10)
        self.assertEqual(len(second_flashcards["cards"]), 10)
        self.assertEqual(
            first_flashcards["cards"][0]["question"],
            "What does Photosynthesis convert?",
        )
        self.assertNotIn("note", first_flashcards["cards"][0]["question"].casefold())
        self.assertNotIn(
            first_flashcards["cards"][0]["answer"].casefold(),
            first_flashcards["cards"][0]["question"].casefold(),
        )
        self.assertTrue({
            card["question"] for card in first_flashcards["cards"]
        }.isdisjoint({
            card["question"] for card in second_flashcards["cards"]
        }))
        self.assertEqual(len(first_quiz["questions"]), 10)
        self.assertEqual(len(second_quiz["questions"]), 10)
        self.assertTrue({
            question["question"] for question in first_quiz["questions"]
        }.isdisjoint({
            question["question"] for question in second_quiz["questions"]
        }))
        self.assertTrue(first_summary["cards"])
        self.assertEqual(
            {card["answer"] for card in first_summary["cards"]},
            {card["answer"] for card in second_summary["cards"]},
        )
        self.assertNotEqual(
            [card["answer"] for card in first_summary["cards"]],
            [card["answer"] for card in second_summary["cards"]],
        )

    def test_flashcard_fallback_ignores_note_metadata(self):
        self.document.content = (
            "Course Name: Machine Learning Driven Data Analysis II and\n"
            "Lab Report – NumPy, Neural Networks and CNNs\n"
            f"{self.document.content}"
        )
        self.db.commit()

        with patch("app.main.ai.groq_ready", return_value=False):
            flashcards = generate_flashcards(
                self.course.id,
                StudySourcesInput(document_ids=[self.document.id]),
                self.user,
                self.db,
            )

        self.assertEqual(len(flashcards["cards"]), 10)
        self.assertFalse(any(
            "course name" in card["answer"].casefold()
            or "lab report" in card["answer"].casefold()
            for card in flashcards["cards"]
        ))


    def test_dashboard_course_query_count_does_not_grow_per_course(self):
        second_course = Course(owner_id=self.user.id, code="BIO102", title="Ecology")
        self.db.add_all([
            second_course,
            *[
                Course(owner_id=self.user.id, code=f"BIO10{number}", title=f"Biology {number}")
                for number in range(3, 8)
            ],
        ])
        self.db.add_all([
            FlashcardDeck(
                course_id=self.course.id,
                topic="Photosynthesis",
                cards_json="[]",
                kind="flashcards",
            ),
            FlashcardDeck(
                course_id=self.course.id,
                topic="Overview",
                cards_json="[]",
                kind="summary",
            ),
            Quiz(course_id=self.course.id, title="Photosynthesis", questions_json="[]"),
        ])
        self.db.commit()

        statements = []
        def capture_statement(connection, cursor, statement, parameters, context, executemany):
            statements.append(statement)

        event.listen(self.engine, "before_cursor_execute", capture_statement)
        try:
            with Session(self.engine) as db:
                result = dashboard(self.user, db)
        finally:
            event.remove(self.engine, "before_cursor_execute", capture_statement)

        self.assertLessEqual(len(statements), 7)
        first_course = next(course for course in result["courses"] if course["id"] == self.course.id)
        self.assertEqual(first_course["deckCount"], 1)
        self.assertEqual(first_course["quizCount"], 1)
        self.assertEqual(result["stats"]["documents"], 1)

    def test_ai_quiz_generation_discards_duplicate_questions_and_options(self):
        generated = {
            "title": "Photosynthesis check",
            "questions": [
                {
                    "question": "Which pigment absorbs sunlight?",
                    "options": ["Chlorophyll", "Glucose", "Oxygen", "Water"],
                    "correctIndex": 0,
                    "explanation": "The notes state that chlorophyll absorbs sunlight.",
                },
                {
                    "question": "Which pigment absorbs sunlight",
                    "options": ["Glucose", "Chlorophyll", "Oxygen", "Water"],
                    "correctIndex": 1,
                    "explanation": "This repeats the first question.",
                },
                {
                    "question": "What gas is released as a byproduct?",
                    "options": ["Oxygen", "Oxygen", "Nitrogen", "Hydrogen"],
                    "correctIndex": 0,
                    "explanation": "The notes state that oxygen is released.",
                },
                {
                    "question": "What gas is released as a byproduct?",
                    "options": ["Oxygen", "Nitrogen", "Hydrogen", "Carbon dioxide"],
                    "correctIndex": 0,
                    "explanation": "The notes state that oxygen is released.",
                },
            ],
        }
        with (
            patch("app.main.ai.groq_ready", return_value=True),
            patch("app.main.ai.generate_json", return_value=generated) as generate,
        ):
            quiz = generate_quiz(
                self.course.id,
                StudySourcesInput(document_ids=[self.document.id]),
                self.user,
                self.db,
            )

        self.assertEqual(len(quiz["questions"]), 10)
        self.assertEqual(quiz["questions"][0]["question"], "Which pigment absorbs sunlight?")
        self.assertEqual(quiz["questions"][1]["question"], "What gas is released as a byproduct?")
        self.assertEqual(
            len({question["question"].casefold() for question in quiz["questions"]}),
            10,
        )
        prompt = generate.call_args_list[0].args[0]
        self.assertIn("different learning target", prompt)
        self.assertIn("exactly 10", prompt)

    def test_ai_generation_returns_exactly_ten_flashcards_and_quiz_questions(self):
        cards = [
            {
                "question": f"What does concept {index} describe?",
                "answer": f"Concept {index} describes a distinct important study fact.",
                "keyPoints": [
                    f"Concept {index} explains one key detail.",
                    "The notes distinguish it from related ideas.",
                ],
            }
            for index in range(10)
        ]
        questions = [
            {
                "question": f"What is the distinct fact about concept {index}?",
                "options": [
                    f"Correct fact for concept {index}",
                    f"Incorrect option A for concept {index}",
                    f"Incorrect option B for concept {index}",
                    f"Incorrect option C for concept {index}",
                ],
                "correctIndex": 0,
                "explanation": f"The notes support the fact about concept {index}.",
            }
            for index in range(10)
        ]
        with (
            patch("app.main.ai.groq_ready", return_value=True),
            patch(
                "app.main.ai.generate_json",
                side_effect=[
                    {"topic": "Course concepts", "cards": cards},
                    {"title": "Course review", "questions": questions},
                ],
            ) as generate,
        ):
            flashcards = generate_flashcards(
                self.course.id,
                StudySourcesInput(document_ids=[self.document.id]),
                self.user,
                self.db,
            )
            quiz = generate_quiz(
                self.course.id,
                StudySourcesInput(document_ids=[self.document.id]),
                self.user,
                self.db,
            )

        self.assertEqual(len(flashcards["cards"]), 10)
        self.assertEqual(len(quiz["questions"]), 10)
        self.assertEqual(
            flashcards["cards"][0]["keyPoints"],
            [
                "Concept 0 explains one key detail.",
                "The notes distinguish it from related ideas.",
            ],
        )
        self.assertEqual(generate.call_count, 2)

    def test_repeated_quizzes_rotate_style_and_avoid_previous_questions(self):
        def quiz_output(prefix):
            return {
                "title": "Course review",
                "questions": [
                    {
                        "question": f"{prefix} question about concept {index}?",
                        "options": [
                            f"Correct fact for {prefix} concept {index}",
                            f"Wrong option A for {prefix} concept {index}",
                            f"Wrong option B for {prefix} concept {index}",
                            f"Wrong option C for {prefix} concept {index}",
                        ],
                        "correctIndex": 0,
                        "explanation": f"The notes support {prefix} concept {index}.",
                    }
                    for index in range(10)
                ],
            }

        with (
            patch("app.main.ai.groq_ready", return_value=True),
            patch(
                "app.main.ai.generate_json",
                side_effect=[
                    quiz_output("First"),
                    quiz_output("First"),
                    quiz_output("Second"),
                ],
            ) as generate,
        ):
            first_quiz = generate_quiz(
                self.course.id,
                StudySourcesInput(document_ids=[self.document.id]),
                self.user,
                self.db,
            )
            second_quiz = generate_quiz(
                self.course.id,
                StudySourcesInput(document_ids=[self.document.id]),
                self.user,
                self.db,
            )

        first_prompt, second_prompt, retry_prompt = [
            call.args[0] for call in generate.call_args_list
        ]
        self.assertIn("Emphasize applying concepts", first_prompt)
        self.assertIn("Emphasize comparing related concepts", second_prompt)
        self.assertIn("First question about concept 0?", second_prompt)
        self.assertIn("First question about concept 0?", retry_prompt)
        self.assertTrue({
            question["question"] for question in first_quiz["questions"]
        }.isdisjoint({
            question["question"] for question in second_quiz["questions"]
        }))

    def test_flashcard_and_summary_prompts_include_prior_sets_and_rotated_styles(self):
        self.db.add_all([
            FlashcardDeck(
                course_id=self.course.id,
                topic="Older flashcards",
                cards_json=json.dumps([{
                    "question": "Previously used flashcard prompt",
                    "answer": "Previously used flashcard answer with enough detail.",
                }]),
                kind="flashcards",
            ),
            FlashcardDeck(
                course_id=self.course.id,
                topic="Older takeaways",
                cards_json=json.dumps([{
                    "question": "Key takeaway",
                    "answer": "Previously used takeaway with enough important details.",
                }]),
                kind="summary",
            ),
        ])
        self.db.commit()
        cards = [
            {
                "question": f"What does concept {index} describe?",
                "answer": f"Concept {index} describes a distinct important study fact.",
                "keyPoints": [
                    f"Concept {index} explains one key detail.",
                    "The notes distinguish it from related ideas.",
                ],
            }
            for index in range(10)
        ]
        takeaways = [
            {
                "heading": "Distinct summary concept",
                "summary": "A distinct summary takeaway describing an important concept for review.",
                "keyPoints": [
                    "The concept connects to the course material.",
                    "Students should remember its important role.",
                ],
            }
        ]
        with (
            patch("app.main.ai.groq_ready", return_value=True),
            patch(
                "app.main.ai.generate_json",
                side_effect=[
                    {"topic": "New flashcards", "cards": cards},
                    {"takeaways": takeaways},
                ],
            ) as generate,
        ):
            generate_flashcards(
                self.course.id,
                StudySourcesInput(document_ids=[self.document.id]),
                self.user,
                self.db,
            )
            generate_summary(
                self.course.id,
                StudySourcesInput(document_ids=[self.document.id]),
                self.user,
                self.db,
            )

        flashcard_prompt, summary_prompt = [
            call.args[0] for call in generate.call_args_list
        ]
        self.assertIn("Previously used flashcard prompt", flashcard_prompt)
        self.assertIn("Emphasize definitions, functions", flashcard_prompt)
        self.assertIn("standalone exam question", flashcard_prompt)
        self.assertIn("never mention 'the note'", flashcard_prompt)
        self.assertIn("never quote or copy a whole source sentence", flashcard_prompt)
        self.assertIn("Previously used takeaway", summary_prompt)
        self.assertIn("Emphasize key definitions", summary_prompt)
        self.assertIn("keyPoints", summary_prompt)

    def test_summary_ai_receives_the_entire_long_document_in_chunks(self):
        ending = "At the end, stomata regulate water loss and gas exchange."
        notes = "Photosynthesis converts light energy into chemical energy in plants. " * 800 + ending
        self.document.content = notes
        self.document.pages_json = json.dumps([[1, notes]])
        self.db.commit()
        generated = [
            {
                "takeaways": [{
                    "heading": f"Section {index} concept",
                    "summary": f"Section {index} includes a distinct important concept students should remember.",
                    "keyPoints": [
                        f"Section {index} describes a separate course concept.",
                        "The detail is important for review.",
                    ],
                }]
            }
            for index in range(1, 4)
        ]

        with (
            patch("app.main.ai.groq_ready", return_value=True),
            patch("app.main.ai.generate_json", side_effect=generated) as generate,
        ):
            summary = generate_summary(
                self.course.id,
                StudySourcesInput(document_ids=[self.document.id]),
                self.user,
                self.db,
            )

        self.assertEqual(generate.call_count, 3)
        self.assertIn(ending, generate.call_args_list[-1].args[0])
        self.assertEqual(len(summary["cards"]), 3)
        self.assertEqual(summary["cards"][0]["heading"], "Section 1 concept")
        self.assertEqual(len(summary["cards"][0]["keyPoints"]), 2)

    def test_summary_fallback_samples_takeaways_from_the_whole_document(self):
        sentences = [
            f"Important biology concept number {index} explains a distinct process and its effects on plant growth and energy transfer."
            for index in range(20)
        ]
        notes = (
            "Learning outcomes: By the end of this lecture students will be able to "
            "describe course content in detail and recall all important terms.\n"
            + " ".join(sentences)
        )
        self.document.content = notes
        self.document.pages_json = json.dumps([[1, notes]])
        self.db.commit()

        with patch("app.main.ai.groq_ready", return_value=False):
            summary = generate_summary(
                self.course.id,
                StudySourcesInput(document_ids=[self.document.id]),
                self.user,
                self.db,
            )

        takeaways = [card["answer"] for card in summary["cards"]]
        self.assertEqual(len(takeaways), 12)
        self.assertIn(sentences[0], takeaways)
        self.assertIn(sentences[-1], takeaways)
        self.assertFalse(any("Learning outcomes" in item for item in takeaways))
        self.assertTrue(all(card["heading"] for card in summary["cards"]))
        self.assertTrue(all(card["keyPoints"] == [] for card in summary["cards"]))

    def test_structured_study_output_rejects_paragraphs_and_accepts_bounded_fields(self):
        long_answer = "A paragraph that is too long for a concise flashcard answer. " * 7
        self.assertEqual(
            _valid_cards({
                "cards": [{
                    "question": "What is the key idea?",
                    "answer": long_answer,
                    "keyPoints": ["First clear fact", "Second clear fact"],
                }]
            }, require_key_points=True),
            [],
        )
        self.assertEqual(
            _valid_cards({
                "cards": [{
                    "question": 'What is the key idea in this note? "Photosynthesis converts light energy into chemical energy in green plants."',
                    "answer": "Photosynthesis converts light energy into chemical energy in green plants.",
                }]
            }),
            [],
        )
        self.assertEqual(
            _valid_takeaways({
                "takeaways": [
                    "A long unstructured paragraph that should no longer be accepted as a takeaway."
                ]
            }),
            [],
        )
        takeaway = {
            "heading": "Photosynthesis",
            "summary": "Plants convert light into stored chemical energy through photosynthesis.",
            "keyPoints": [
                "Chlorophyll absorbs sunlight.",
                "The process produces glucose and oxygen.",
            ],
        }
        self.assertEqual(_valid_takeaways({"takeaways": [takeaway]}), [takeaway])

    def test_study_sentences_split_slide_lines_and_numbered_items(self):
        first = "Photosynthesis converts light energy into chemical energy in green plants."
        second = "Chlorophyll absorbs sunlight and helps power glucose production in leaves."
        document = CourseDocument(
            file_name="slides.txt",
            content=f"Slide title\n1. {first}\n2. {second}",
            pages_json=json.dumps([[1, ""]]),
        )

        self.assertEqual(_sentences([document]), [f"1. {first}", f"2. {second}"])


if __name__ == "__main__":
    unittest.main()
