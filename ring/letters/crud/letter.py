"""CRUD operations for letter management.

This module provides functions for managing letters in the Ring system, including
creation, scheduling, question management, and task scheduling for reminders.
"""

from __future__ import annotations

import random
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any, Sequence

from loguru import logger
from sqlalchemy import ColumnElement, select
from sqlalchemy.orm import selectinload

from ring.api_identifier import util as api_identifier_crud
from ring.async_scheduler.scheduler import job_factory
from ring.email_util import send_email
from ring.letters.constants import (
    DEFAULT_QUESTIONS,
    LATE_QUESTION_CUTOFF,
    LATE_QUESTION_EMAIL_DELAY,
    LATE_QUESTION_EMAIL_WINDOW,
    LETTER_PROMOTION_LOOKAHEAD,
    QUESTION_BANK,
    LetterStatus,
    LetterType,
)
from ring.letters.crud.question import create_question
from ring.letters.models.letter_model import Letter
from ring.letters.models.question_model import Question
from ring.letters.models.response_model import Response
from ring.letters.send_threshold import (
    automatic_send_deferrals_exhausted,
    defer_letter_send,
    has_send_date_arrived,
    hold_letter_for_send_threshold,
    letter_send_is_stale,
)
from ring.notifications.crud.dispatch import notify_users
from ring.parties.models.group_model import Group
from ring.parties.models.user_model import User
from ring.s3.models.s3_model import MediaType
from ring.search.crud.hybrid_search import (
    create_hybrid_search_document,
    register_search_function,
)
from ring.search.models.hybrid_search import (
    HybridSearchDocument,
    SearchableType,
)
from ring.tasks.crud import schedule as schedule_crud
from ring.tasks.crud.send_email_task import (
    CompiledLetterDict,
    construct_send_letter_email,
)
from ring.tasks.models.task_model import Task, TaskStatus, TaskType

if TYPE_CHECKING:
    from sqlalchemy.orm import Session


def get_letters(
    db: Session,
    group_api_id: str,
    letter_type: LetterType | None = None,
    skip: int = 0,
    limit: int = 100,
) -> Sequence[Letter]:
    """Retrieve letters for a specific group with pagination.

    Args:
        db (Session): Database session
        group_api_id (str): API identifier of the group
        letter_type (LetterType): Type of letter to get
        skip (int, optional): Number of records to skip. Defaults to 0.
        limit (int, optional): Maximum number of records to return. Defaults to 100.

    Returns:
        Sequence[Letter]: List of letters

    Raises:
        IDNotFoundException: If group with given API ID is not found
    """
    group = api_identifier_crud.get_model(db, Group, api_id=group_api_id)
    query = (
        select(Letter)
        .filter(Letter.group == group)
        .options(
            selectinload(Letter.questions)
            .selectinload(Question.responses)
            .selectinload(Response.participant)
        )
    )
    if letter_type:
        query = query.filter(Letter.letter_type == letter_type)
    query = query.offset(skip).limit(limit)
    return db.scalars(query).all()


def get_letters_for_user(
    db: Session, user: User, filters: list[ColumnElement[bool]] | None = None
) -> Sequence[Letter]:
    """Return all letters that a user is a participant in.

    Args:
        db (Session): Database session
        user (User): User to get letters for
        filters (list[ColumnElement[bool]] | None, optional): Additional filters to apply. Defaults to None.

    Returns:
        Sequence[Letter]: List of letters
    """
    query_filters = [User.id == user.id]
    if filters:
        query_filters.extend(filters)
    return db.scalars(
        select(Letter)
        .join(Letter.participants)
        .filter(*query_filters)
        .options(
            selectinload(Letter.participants),
            selectinload(Letter.group).selectinload(Group.key_values),
            selectinload(Letter.questions)
            .selectinload(Question.responses)
            .selectinload(Response.participant),
        )
    ).all()


def create_letter(
    db: Session,
    group_api_id: str,
    send_at: datetime,
    number: int | None = None,
    letter_status: LetterStatus = LetterStatus.UPCOMING,
    letter_type: LetterType = LetterType.CYCLIC,
    title: str | None = None,
) -> Letter:
    """Create a new letter for a group.

    Args:
        db (Session): Database session
        group_api_id (str): API identifier of the group
        send_at (datetime): When the letter should be sent
        number (int | None, optional): Sequential number for the letter. Defaults to None.
        letter_status (LetterStatus, optional): Status of the letter. Defaults to UPCOMING.
        letter_type (LetterType, optional): Type of letter. Defaults to CYCLIC.
        title (str | None, optional): Title of the letter. Defaults to None.

    Returns:
        Letter: Newly created letter

    Raises:
        IDNotFoundException: If group with given API ID is not found
    """
    group = api_identifier_crud.get_model(
        db,
        Group,
        api_id=group_api_id,
    )
    db_letter = Letter.create(
        group,
        send_at,
        letter_status,
        number=number,
        letter_type=letter_type,
        title=title,
    )
    db.add(db_letter)
    if search_document := create_letter_search_document(db, db_letter):
        db.add(search_document)

    # Flush so the letter has a database id before tasks are registered;
    # otherwise the send/reminder tasks are stored with "letter_id": None
    # and task execution has to guess which letter to send.
    db.flush()
    upsert_letter_tasks(db, db_letter, send_at)
    return db_letter


def create_letter_with_questions(
    db: Session,
    group_api_id: str,
    send_at: datetime,
    number: int | None = None,
    letter_status: LetterStatus = LetterStatus.UPCOMING,
) -> Letter:
    """Create a new letter with bank questions, then group defaults.

    Args:
        db (Session): Database session
        group_api_id (str): API identifier of the group
        send_at (datetime): When the letter should be sent
        number (int | None, optional): Sequential number for the letter. Defaults to None.
        letter_status (LetterStatus, optional): Status of the letter. Defaults to UPCOMING.

    Returns:
        Letter: Newly created letter with questions

    Raises:
        IDNotFoundException: If group with given API ID is not found
    """
    letter = create_letter(db, group_api_id, send_at, number, letter_status)
    group = api_identifier_crud.get_model(db, Group, api_id=group_api_id)
    add_random_questions(db, letter)
    if not group.default_questions:
        add_default_questions(db, letter)
    else:
        for question in group.default_questions:
            add_question(db, letter, question.question_text)
    return letter


def advance_cyclic_letter(
    db: Session,
    group: Group,
    *,
    after: Letter | None = None,
) -> Letter | None:
    """Ensure a cyclic group has an upcoming letter after ``after``.

    This is the single owner of "create the next cyclic letter". Promote,
    ``edit_letter``, postpend, and the send-email fallback all call it so
    numbering, seeded questions, and successor send_at stay in one place.

    If an upcoming cyclic letter already exists, it is returned unchanged.
    Otherwise a new letter is created with ``create_letter_with_questions``
    (3 bank questions, then group defaults, ``MAX(number)+1``).

    ``after`` is the letter that just left the cadence (promoted or sent).
    When omitted, the latest in-progress cyclic letter is used. Returns
    None when there is no letter to advance from and no upcoming letter.
    """
    if group.upcoming_letters:
        return group.upcoming_letters[0]
    source = after
    if source is None and group.in_progress_letters:
        source = group.in_progress_letters[-1]
    if source is None:
        return None
    return create_letter_with_questions(
        db,
        group.api_identifier,
        source.send_at + timedelta(days=group.cycle_length),
    )


def ensure_upcoming_cyclic_letter(db: Session, group: Group) -> Letter | None:
    """Create the next upcoming cyclic letter when the group is missing one.

    Used after promoting a letter to IN_PROGRESS (scheduler or edit) so a
    number-gap unique violation or a manual status flip cannot leave the
    cadence without a successor. Returns None when an upcoming letter
    already exists; otherwise delegates to ``advance_cyclic_letter``.
    """
    if group.upcoming_letters:
        return None
    return advance_cyclic_letter(db, group)


def edit_letter(
    db: Session,
    letter: Letter,
    send_at: datetime | None = None,
    title: str | None = None,
    status: LetterStatus | None = None,
    *,
    reset_automatic_send_deferrals: bool = False,
) -> Letter:
    """Update a letter's send time and associated tasks.

    ``reset_automatic_send_deferrals`` is for a person choosing a new
    ``send_at``. Automatic deferrals call this without the flag so they
    keep the counter, then increment it themselves. ``status`` of SENT is
    rejected; sending a letter is not an edit.

    Args:
        db (Session): Database session
        letter (Letter): Letter to update
        send_at (datetime): New time to send the letter

    Returns:
        Letter: Updated letter
    """
    if send_at:
        upsert_letter_tasks(db, letter, send_at)
        letter.send_at = send_at
        if reset_automatic_send_deferrals:
            letter.automatic_send_deferral_count = 0
    if status == LetterStatus.SENT:
        raise ValueError("Cannot mark a letter sent by editing it")
    if status:
        previous_status = letter.status
        letter.status = status
        if status == LetterStatus.IN_PROGRESS:
            delete_letter_task(
                db,
                letter,
                TaskType.REMINDER_EMAIL,
                LetterStatus.UPCOMING,
                letter.id,
            )
            if previous_status != LetterStatus.IN_PROGRESS:
                ensure_upcoming_cyclic_letter(db, letter.group)
    if title:
        letter.title = title
    db.flush()
    return letter


def delete_letter_task(
    db: Session,
    letter: Letter,
    task_type: TaskType,
    letter_status: LetterStatus,
    letter_id: int,
) -> None:
    """Delete a letter task.

    Args:
        db (Session): Database session
        letter (Letter): Letter to delete task for
        task_type (TaskType): Type of task to delete
    """
    schedule_crud.unregister_task(
        db,
        letter.group.schedule,
        task_type,
        filters=[
            Task.arguments
            == {"letter_id": letter_id, "letter_status": letter_status},
        ],
    )


def upsert_letter_tasks(
    db: Session, letter: Letter, send_at: datetime
) -> None:
    """Create or update tasks associated with a letter.

    Creates or updates tasks for:
    - Sending the letter email
    - Sending reminder emails (8 days and 1 day before)

    Args:
        db (Session): Database session
        letter (Letter): Letter to create/update tasks for
        send_at (datetime): When the letter should be sent
    """
    # send email
    send_email_task = schedule_crud.update_task(
        db,
        letter.group.schedule,
        TaskType.SEND_EMAIL,
        letter.send_at,
        send_at,
        {"letter_id": letter.id},
    )
    if not send_email_task:
        schedule_crud.register_task(
            db,
            letter.group.schedule,
            TaskType.SEND_EMAIL,
            send_at,
            {"letter_id": letter.id},
        )

    # reminder email 1
    if letter.status == LetterStatus.UPCOMING:
        if send_at - timedelta(days=8) < datetime.now(tz=UTC):
            schedule_crud.unregister_task(
                db,
                letter.group.schedule,
                TaskType.REMINDER_EMAIL,
                letter.send_at - timedelta(days=8),
            )
        else:
            reminder_email_task_1 = schedule_crud.update_task(
                db,
                letter.group.schedule,
                TaskType.REMINDER_EMAIL,
                letter.send_at - timedelta(days=8),
                send_at - timedelta(days=8),
            )
            if not reminder_email_task_1:
                schedule_crud.register_task(
                    db,
                    letter.group.schedule,
                    TaskType.REMINDER_EMAIL,
                    send_at - timedelta(days=8),
                    {
                        "letter_id": letter.id,
                        "letter_status": LetterStatus.UPCOMING,
                    },
                )

    # reminder email 2
    if send_at - timedelta(days=1) <= datetime.now(tz=UTC):
        schedule_crud.unregister_task(
            db,
            letter.group.schedule,
            TaskType.REMINDER_EMAIL,
            letter.send_at - timedelta(days=1),
        )
    else:
        reminder_email_task_2 = schedule_crud.update_task(
            db,
            letter.group.schedule,
            TaskType.REMINDER_EMAIL,
            letter.send_at - timedelta(days=1),
            send_at - timedelta(days=1),
        )
        if not reminder_email_task_2:
            schedule_crud.register_task(
                db,
                letter.group.schedule,
                TaskType.REMINDER_EMAIL,
                send_at - timedelta(days=1),
                {
                    "letter_id": letter.id,
                    "letter_status": LetterStatus.IN_PROGRESS,
                },
            )


def reorder_questions(
    db: Session,
    letter: Letter,
    question_api_identifiers: Sequence[str],
) -> Letter:
    """Set each question's position from a full permutation of the letter.

    Args:
        db (Session): Database session
        letter (Letter): Letter whose questions are reordered
        question_api_identifiers (Sequence[str]): Every question on the
            letter exactly once, in the new display order

    Returns:
        Letter: The same letter, with positions 0..n-1

    Raises:
        ValueError: If the ids are missing, duplicated, or from another letter
    """
    questions_by_api_id = {
        question.api_identifier: question for question in letter.questions
    }
    submitted = list(question_api_identifiers)
    expected = set(questions_by_api_id)
    if len(submitted) != len(expected) or set(submitted) != expected:
        raise ValueError(
            "question_api_identifiers must list each of this letter's "
            "questions exactly once"
        )
    for position, api_identifier in enumerate(submitted):
        questions_by_api_id[api_identifier].position = position
    db.flush()
    return letter


def _shift_questions_from(letter: Letter, position: int) -> None:
    """Move every question at or after ``position`` down by one."""
    for question in letter.questions:
        if question.position >= position:
            question.position += 1


def add_question(
    db: Session, letter: Letter, question_text: str, author: User | None = None
) -> Question:
    """Add a question to a letter.

    An in-progress letter marks the question late and places it after any
    earlier late questions, at the top when it is the first. Upcoming
    letters keep the previous rule: an authored question is inserted above
    the first seeded question, and an unauthored question is appended.
    Both of those save ``added_late`` as false.

    Args:
        db (Session): Database session
        letter (Letter): Letter to add question to
        question_text (str): Text of the question
        author (User | None, optional): Author of the question. Defaults to None.

    Returns:
        Question: Created question
    """
    added_late = letter.status == LetterStatus.IN_PROGRESS
    position = None
    if added_late:
        late_positions = [
            question.position
            for question in letter.questions
            if question.added_late
        ]
        position = max(late_positions) + 1 if late_positions else 0
        _shift_questions_from(letter, position)
    elif author is not None:
        seeded_positions = [
            question.position
            for question in letter.questions
            if question.author is None
        ]
        if seeded_positions:
            position = min(seeded_positions)
            _shift_questions_from(letter, position)
    return create_question(
        db,
        letter,
        question_text,
        author=author,
        position=position,
        added_late=added_late,
    )


def late_question_cutoff_reached(letter: Letter) -> bool:
    """True when an in-progress letter is within 24h of its send time.

    Upcoming letters are not cut off. A null ``send_at`` is not cut off.
    The group admin is not exempt.
    """
    if letter.status != LetterStatus.IN_PROGRESS or letter.send_at is None:
        return False
    return letter.send_at <= datetime.now(tz=UTC) + LATE_QUESTION_CUTOFF


def late_question_recipients(
    letter: Letter, author: User | None
) -> list[User]:
    """Participants who already responded, excluding the question author.

    People with no responses on this letter are left out. The same list
    is used for the inbox item, the push, and the batched email.
    """
    responder_ids = {user.id for user in letter.responders}
    author_id = author.id if author is not None else None
    return [
        participant
        for participant in letter.participants
        if participant.id in responder_ids and participant.id != author_id
    ]


def notify_late_question(
    db: Session, letter: Letter, author: User | None
) -> None:
    """Inbox and push for a question added to an in-progress letter.

    Recipients come from ``late_question_recipients``. Upcoming letters
    send nothing. ``notify_users`` writes the inbox rows in this
    transaction and logs push failures without raising, so a failed push
    does not fail the add. A successful in-progress add also schedules
    the batched late-question email.

    Args:
        db (Session): Database session
        letter (Letter): Letter the question was added to
        author (User | None): Author of the new question
    """
    if letter.status != LetterStatus.IN_PROGRESS:
        return
    recipients = late_question_recipients(letter, author)
    loop_label = letter.title if letter.title else f"#{letter.number}"
    author_name = author.name if author is not None else "Someone"
    notify_users(
        db,
        recipients,
        title="New question",
        body=(
            f"{author_name} added a question to {loop_label} "
            f"in {letter.group.name}"
        ),
        target_api_id=letter.api_identifier,
    )
    schedule_late_question_email(db, letter)


def _pending_late_question_email_task(
    db: Session, letter: Letter
) -> Task | None:
    """Return this letter's pending late-question email task, if any."""
    tasks = db.scalars(
        select(Task).where(
            Task.schedule_id == letter.group.schedule.id,
            Task.type == TaskType.LATE_QUESTION_EMAIL,
            Task.status == TaskStatus.PENDING,
        )
    ).all()
    for task in tasks:
        raw_letter_id = task.arguments.get("letter_id")
        if raw_letter_id is not None and int(raw_letter_id) == letter.id:
            return task
    return None


def schedule_late_question_email(db: Session, letter: Letter) -> Task | None:
    """Queue one late-question email task, or fold into the pending one.

    The first late question in a window schedules a one-shot task
    ``LATE_QUESTION_EMAIL_DELAY`` later. Later questions while that task
    is still pending join it and do not schedule a second email. After
    an email has gone out, the next batch waits until
    ``LATE_QUESTION_EMAIL_WINDOW`` has passed. Nothing is queued once
    the letter is inside the late-question cutoff, or when it is not in
    progress.

    Args:
        db (Session): Database session
        letter (Letter): Letter that just gained a late question

    Returns:
        Task | None: The pending task, or None when nothing was queued.
    """
    if letter.status != LetterStatus.IN_PROGRESS:
        return None
    if late_question_cutoff_reached(letter):
        return None
    pending = _pending_late_question_email_task(db, letter)
    if pending is not None:
        return pending
    now = datetime.now(tz=UTC)
    last_sent = letter.last_late_question_email_at
    if last_sent is not None and now < last_sent + LATE_QUESTION_EMAIL_WINDOW:
        execute_at = last_sent + LATE_QUESTION_EMAIL_WINDOW
    else:
        execute_at = now + LATE_QUESTION_EMAIL_DELAY
    return schedule_crud.register_task(
        db,
        letter.group.schedule,
        TaskType.LATE_QUESTION_EMAIL,
        execute_at,
        {"letter_id": letter.id, "attempt": 1},
    )


def add_default_questions(db: Session, letter: Letter) -> Sequence[Question]:
    """Add default questions to a letter.

    Args:
        db (Session): Database session
        letter (Letter): Letter to add questions to

    Returns:
        Sequence[Question]: List of created questions
    """
    questions = []
    for question_text in DEFAULT_QUESTIONS:
        question = add_question(db, letter, question_text)
        questions.append(question)
    return questions


def add_random_questions(
    db: Session, letter: Letter, num_questions: int = 3
) -> Sequence[Question]:
    """Add random questions from the question bank to a letter.

    Args:
        db (Session): Database session
        letter (Letter): Letter to add questions to
        num_questions (int, optional): Number of questions to add. Defaults to 3.

    Returns:
        Sequence[Question]: List of created questions
    """
    questions = []
    for question_text in random.sample(QUESTION_BANK, num_questions):
        question = add_question(db, letter, question_text)
        questions.append(question)
    return questions


def compile_letter_dict(
    letter: Letter,
) -> CompiledLetterDict:
    """Compile a letter's questions and responses into a dictionary format.

    Args:
        letter (Letter): Letter to compile

    Returns:
        CompiledLetterDict: Question text mapped to responses with media
            (url, media type) pairs.
    """

    def construct_question_text(question: Question) -> str:
        """Construct the display text for a question.

        Args:
            question (Question): Question to format

        Returns:
            str: Formatted question text with optional author
        """
        return (
            f"{question.author.name}: {question.question_text}"
            if question.author
            else question.question_text
        )

    return {
        construct_question_text(question): [
            (
                f"{response.participant.name}: {response.response_text}",
                [
                    (
                        assoc.image.qualified_s3_url,
                        MediaType(assoc.image.media_type),
                    )
                    for assoc in response.image_associations
                ],
            )
            for response in question.responses
        ]
        for question in sorted(letter.questions, key=lambda q: q.position)
    }


def letter_email_title(letter: Letter) -> str:
    """Build the email subject/title for a letter send."""
    display = str(letter.title) if letter.title else f"#{letter.number}"
    return f"Ring Newsletter {display} for {letter.group.name}"


def lock_letter_for_update(db: Session, letter_id: int) -> Letter:
    """Lock a letter row and return the current database state.

    ``send_letter_now``, ``execute_send_email_task``, and postpend all
    take this lock before emailing and hold it until they commit,
    including across the provider call. Dropping it on one of those
    paths lets that path email a letter another path already sent.
    """
    return db.scalars(
        select(Letter)
        .where(Letter.id == letter_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()


def send_letter_now(db: Session, letter: Letter) -> Letter:
    """Send an in-progress letter, skipping the responder gate.

    Locks the letter. A letter that is already SENT is returned
    unchanged, so a second call does not email again. Any other status
    raises ValueError. When the email provider rejects the send, the
    letter stays IN_PROGRESS. On success the cyclic loop advances the
    same way the scheduled send does after its gate.
    """
    locked = lock_letter_for_update(db, letter.id)
    if locked.status == LetterStatus.SENT:
        return locked
    if locked.status != LetterStatus.IN_PROGRESS:
        raise ValueError("Only an in-progress letter can be sent now")
    if not send_letter_email(db, locked):
        return locked
    advance_cyclic_letter(db, locked.group, after=locked)
    return locked


def send_letter_email(db: Session, letter: Letter) -> bool:
    """Email a letter to its participants and mark it SENT on success.

    A letter with no participants has nobody to email, so it is marked
    SENT immediately. When the email provider rejects the send, the letter
    is left IN_PROGRESS so a later poll can retry.

    Returns:
        bool: True when the letter is now SENT.
    """
    recipients = [u.email for u in letter.participants]
    if not recipients:
        logger.info(
            "Letter {} has no participants to email; marking it sent".format(
                letter.id
            )
        )
        letter.status = LetterStatus.SENT
        return True
    message_id = send_email(
        construct_send_letter_email(
            recipients,
            letter_email_title(letter),
            letter.api_identifier,
            compile_letter_dict(letter),
        )
    )
    if not message_id:
        logger.warning(
            "Letter email for letter {} was not accepted; leaving it "
            "in progress for retry".format(letter.id)
        )
        return False
    from ring.tasks.crud.task import _note_email_dispatched

    _note_email_dispatched()
    letter.status = LetterStatus.SENT
    logger.info("Message ID:" + message_id)
    logger.info("Sent letter email to {}".format(recipients))
    notify_users(
        db,
        letter.participants,
        title="New letter",
        body=f"{letter_email_title(letter)} is ready to read",
        target_api_id=letter.api_identifier,
    )
    return True


def has_outstanding_send_task(db: Session, letter: Letter) -> bool:
    """Return True when a send-email task still owns sending this letter.

    Legacy tasks were registered without a ``letter_id`` argument, so the
    check matches on the group's schedule: any pending or in-progress
    send-email task due at or before the letter's send date means the task
    pipeline is (about to be) sending this letter, and the postpend job
    must not touch it.
    """
    outstanding = db.scalars(
        select(Task)
        .where(
            Task.schedule_id == letter.group.schedule.id,
            Task.type == TaskType.SEND_EMAIL,
            Task.status.in_([TaskStatus.PENDING, TaskStatus.IN_PROGRESS]),
            Task.execute_at <= letter.send_at,
        )
        .limit(1)
    ).first()
    return outstanding is not None


def collect_future_letters(
    db: Session,
    curr_time: datetime,
) -> tuple[Sequence[Letter], Sequence[Letter]]:
    """Collect letters that need to be promoted or postpended.

    Upcoming letters are promoted ``LETTER_PROMOTION_LOOKAHEAD`` before their
    send date so participants get a response window before the letter goes
    out; they are only collected if the group does not already have an
    in-progress letter. In-progress cyclic letters still in their response
    window with no upcoming successor are collected too, so a failed promote
    or a manual IN_PROGRESS edit can still queue the next letter.
    In-progress letters are collected for postpend once their send date has
    arrived, regardless of whether the group already has an upcoming letter
    — the postpend job itself decides whether a letter still needs to be
    sent, deferred, or left to its send-email task.

    Args:
        db (Session): Database session
        curr_time (datetime): The current time

    Returns:
        tuple[Sequence[Letter], Sequence[Letter]]: Tuple containing:
            - Letters to be postpended
            - Letters to be promoted to IN_PROGRESS
    """
    letters_to_promote = db.scalars(
        select(Letter)
        .where(
            Letter.letter_type == LetterType.CYCLIC,
            Letter.status == LetterStatus.UPCOMING,
            Letter.send_at <= curr_time + LETTER_PROMOTION_LOOKAHEAD,
        )
        .order_by(Letter.send_at)
    ).all()

    letters_to_postpend = db.scalars(
        select(Letter)
        .where(
            Letter.letter_type == LetterType.CYCLIC,
            Letter.status == LetterStatus.IN_PROGRESS,
            Letter.send_at <= curr_time,
        )
        .order_by(Letter.send_at)
    ).all()
    letters_to_promote = [
        l for l in letters_to_promote if not l.group.in_progress_letters
    ]
    # Heal cyclic groups already in their response window that never got a
    # successor (promote crashed after a number-gap unique violation, or
    # someone flipped the letter to IN_PROGRESS via edit).
    open_in_progress = db.scalars(
        select(Letter)
        .where(
            Letter.letter_type == LetterType.CYCLIC,
            Letter.status == LetterStatus.IN_PROGRESS,
            Letter.send_at > curr_time,
        )
        .order_by(Letter.send_at)
    ).all()
    letters_to_promote = list(letters_to_promote) + [
        letter
        for letter in open_in_progress
        if not letter.group.upcoming_letters
    ]
    return letters_to_postpend, letters_to_promote


def promote_and_create_new_letters_with_session(
    db: Session, letter_ids: list[int]
) -> None:
    """Promote letters to IN_PROGRESS and create new upcoming letters.

    This helper is used by the scheduled promote job and tests that need to
    provide their own transaction-scoped session.

    It also creates new upcoming letters for the affected groups and schedules
    email notifications to participants that the newsletter is now open for
    responses.

    Args:
        db (Session): Database session
        letter_ids (list[int]): IDs of letters to promote
    """
    from ring.async_scheduler.scheduler import scheduler
    from ring.tasks.crud.task import send_response_open_email

    logger.info(f"Promoting letters: {letter_ids}")
    letters = db.scalars(select(Letter).where(Letter.id.in_(letter_ids))).all()
    for letter in letters:
        was_upcoming = letter.status == LetterStatus.UPCOMING
        if was_upcoming:
            letter.status = LetterStatus.IN_PROGRESS
        ensure_upcoming_cyclic_letter(db, letter.group)
        if was_upcoming:
            # Schedule async job to send email notification
            scheduler.add_job(
                send_response_open_email,
                args=[letter.id],
            )
    db.commit()


@job_factory("promote_and_create_new_letters")
def promote_and_create_new_letters(db: Session, letter_ids: list[int]) -> None:
    """Promote letters to IN_PROGRESS and create new upcoming letters.

    This task is triggered when letters need to be promoted from UPCOMING to
    IN_PROGRESS status. It also creates new upcoming letters for the affected groups
    and schedules email notifications to participants that the newsletter is now
    open for responses.

    Args:
        db (Session): Database session
        letter_ids (list[int]): IDs of letters to promote
    """
    from ring.tasks.crud.promote_backoff import (
        mark_promote_failed,
        mark_promote_succeeded,
    )

    try:
        promote_and_create_new_letters_with_session(db, letter_ids)
    except Exception as exc:
        mark_promote_failed(letter_ids, exc)
        raise
    mark_promote_succeeded(letter_ids)


def postpend_upcoming_letters_with_session(
    db: Session, letter_ids: list[int]
) -> None:
    """Send and close overdue letters that lost their send-email task.

    This helper is used by the scheduled postpend job and tests that need to
    provide their own transaction-scoped session.

    Letters whose send date has not arrived yet are left untouched, still
    open for responses, no matter how many participants have responded.
    Letters with an outstanding send-email task are skipped — that task owns
    sending, deferring, and marking the letter SENT, and touching the letter
    here would race it. Letters below the responder send threshold are left
    in progress and have their send date deferred. What remains are overdue
    letters whose send task failed or never delivered: those are locked,
    emailed, and marked SENT here, and the group's next letter is created
    when missing. A letter already sent by an admin or the scheduled task
    is left alone.
    """
    letters = db.scalars(select(Letter).where(Letter.id.in_(letter_ids))).all()
    for letter in letters:
        if not has_send_date_arrived(letter):
            logger.info(
                "Not postpending letter {}: send date {} not reached".format(
                    letter.id, letter.send_at
                )
            )
            continue
        if has_outstanding_send_task(db, letter):
            logger.info(
                "Not postpending letter {}: a send-email task is still "
                "responsible for it".format(letter.id)
            )
            continue
        if letter_send_is_stale(
            letter.send_at
        ) and not automatic_send_deferrals_exhausted(letter):
            defer_letter_send(db, letter)
            continue
        if hold_letter_for_send_threshold(db, letter):
            continue
        locked = lock_letter_for_update(db, letter.id)
        if locked.status != LetterStatus.IN_PROGRESS:
            logger.info(
                "Not postpending letter {}: status is {}".format(
                    locked.id, locked.status
                )
            )
            continue
        if not send_letter_email(db, locked):
            continue
        advance_cyclic_letter(db, locked.group, after=locked)
    db.commit()


@job_factory("postpend_upcoming_letters")
def postpend_upcoming_letters(db: Session, letter_ids: list[int]) -> None:
    """Send and close overdue letters that lost their send-email task.

    This task is triggered for in-progress letters whose send date has
    arrived. It also creates a new upcoming letter for groups without one.

    Args:
        db (Session): Database session
        letter_ids (list[int]): IDs of letters to postpend
    """
    postpend_upcoming_letters_with_session(db, letter_ids)


def add_participants(
    db: Session, letter: Letter, participants: list[User]
) -> None:
    """Add participants to a letter.

    Args:
        db (Session): Database session
        letter (Letter): Letter to add participants to
        participants (list[User]): Users to add as participants
    """
    letter.participants.extend(participants)


@register_search_function(SearchableType.LETTER, Letter)
def create_letter_search_document(
    db: Session, letter: Letter
) -> HybridSearchDocument:
    """Create a search document for a letter.

    Args:
        db (Session): Database session
        letter (Letter): Letter to create a search document for

    Returns:
        HybridSearchDocument: Search document for the letter
    """
    question_texts = " ".join(
        question.question_text for question in letter.questions
    )
    participant_names = " ".join(
        participant.name for participant in letter.participants
    )
    raw_text = f"{letter.group.name} {question_texts} {participant_names}"
    return create_hybrid_search_document(
        db, raw_text, letter.api_identifier, SearchableType.LETTER
    )
