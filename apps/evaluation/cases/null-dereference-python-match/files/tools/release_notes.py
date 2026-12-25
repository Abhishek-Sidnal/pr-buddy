import re
import subprocess

TICKET = re.compile(r"([A-Z]+-\d+): ")


def subjects(since: str) -> list[str]:
    """Return the subject of every commit after a tag, merge commits included."""
    result = subprocess.run(
        ["git", "log", "--format=%s", f"{since}..HEAD"],
        check=True,
        capture_output=True,
        text=True,
    )
    return result.stdout.splitlines()


def render(since: str) -> str:
    lines = []
    for subject in subjects(since):
        ticket = TICKET.match(subject).group(1)
        lines.append(f"- [{ticket}](https://tickets.example.com/{ticket}) {subject}")
    return "\n".join(lines)
