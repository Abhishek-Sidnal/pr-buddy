# ADR 0002 — Visual direction: Console

- **Status:** Accepted, 2026-12-25
- **Decided by:** the maintainer, who was offered three directions: Console (dark, violet accent),
  Report (light, editorial, serif headings) and Signal (lime brand block, large counts, cards)
- **Supersedes:** [ADR 0001](0001-visual-direction.md)

## Decision

The dashboard and the front page use **Console**: near-black surfaces, hairlines in place of
cards and shadows, one violet accent, and a monospaced face for every identifier. (Amended by
D-153: lists, figures and findings stand on panels, and there is one shadow and one gradient.) It is designed
dark first; the light theme and "follow the system" stay. The fonts are Geist Sans and Geist Mono.

The design is a system that is enforced, not a set of pages: every colour, size, space, layer and
duration is a token, and a test fails when a style sheet uses anything else.

## Why

PR Buddy is a tool for developers, who read identifiers, paths and lines of code in it. Console
puts those first, is quiet around them, and can be used from the keyboard.

## Consequences

- Violet is reserved for the primary action, the current place and the selected option.
- Status and severity are a coloured dot and a word. The word carries the meaning.
- The sidebar holds the product name, the commands, the navigation and the account. There is no
  top bar on a wide screen.
- A command palette opens with Ctrl+K or Cmd+K (D-149).
- The fonts are bundled under the SIL Open Font License 1.1, because the Content-Security-Policy
  allows fonts from the dashboard's own origin only. The policy did not change.
- The rules are in [DESIGN-SYSTEM.md](../DESIGN-SYSTEM.md).
