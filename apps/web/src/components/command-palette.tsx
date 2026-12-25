import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { plural } from "../format.js";
import { usePresence } from "../use-presence.js";
import { Icon, type IconName } from "./icon.js";

export interface Command {
  readonly id: string;
  /** Commands with the same group must follow each other in the list. */
  readonly group: string;
  readonly label: string;
  readonly icon: IconName;
  readonly run: () => void;
  /** The ID of the element that gets the focus after running. Without it, whatever had it. */
  readonly focusAfter?: string;
}

/** How the shortcut is written on this person's keyboard. */
export function paletteShortcut(): string {
  return /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘K" : "Ctrl K";
}

/** Calls `onToggle` for Ctrl+K and Cmd+K, wherever the focus is. */
export function usePaletteShortcut(onToggle: () => void): void {
  // Before the first paint: whoever can see the button can use its shortcut.
  useLayoutEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      const isShortcut =
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "k";
      if (isShortcut) {
        event.preventDefault();
        onToggle();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onToggle]);
}

/** Every word typed must appear in the command's name or in the name of its group. */
function findCommands(commands: readonly Command[], query: string): readonly Command[] {
  const words = query.toLowerCase().split(" ");
  return commands.filter((command) => {
    const text = `${command.group} ${command.label}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/**
 * A dialog to go somewhere or do something by typing. The input keeps the focus throughout; the
 * command that Enter would run is announced through `aria-activedescendant`, as for any
 * combobox with a list.
 */
export function CommandPalette(props: {
  readonly isOpen: boolean;
  readonly commands: readonly Command[];
  readonly onClose: () => void;
}): ReactNode {
  const { isOpen, onClose } = props;
  const isDrawn = usePresence(isOpen);
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const focusAfter = useRef<string>(undefined);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);

  const matches = findCommands(props.commands, query);
  const groups = [...new Set(matches.map((command) => command.group))];
  const active = matches[selected];
  const optionId = (command: Command): string => `${id}-${command.id}`;
  const activeId = isOpen && active !== undefined ? optionId(active) : undefined;

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const element = dialog.current;
    const previous = document.activeElement;
    focusAfter.current = undefined;
    setQuery("");
    setSelected(0);
    // A modal dialog: the browser keeps the rest of the page out of reach until it is closed.
    element?.showModal();
    input.current?.focus();
    return () => {
      element?.close();
      const target =
        focusAfter.current === undefined ? previous : document.getElementById(focusAfter.current);
      if (target instanceof HTMLElement) {
        target.focus();
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (activeId !== undefined) {
      document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
    }
  }, [activeId]);

  if (!isDrawn) {
    return null;
  }

  const run = (command: Command): void => {
    focusAfter.current = command.focusAfter;
    onClose();
    command.run();
  };

  const move = (step: number): void => {
    if (matches.length > 0) {
      setSelected((selected + step + matches.length) % matches.length);
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    // While text is being composed, these keys belong to the input method.
    if (event.nativeEvent.isComposing) {
      return;
    }
    const actions: Readonly<Record<string, () => void>> = {
      ArrowDown: () => {
        move(1);
      },
      ArrowUp: () => {
        move(-1);
      },
      Enter: () => {
        if (active !== undefined) {
          run(active);
        }
      },
      Escape: onClose,
    };
    const action = actions[event.key];
    if (action !== undefined) {
      event.preventDefault();
      action();
    }
  };

  return (
    <dialog
      ref={dialog}
      className="palette"
      aria-label="Commands"
      aria-hidden={!isOpen}
      inert={!isOpen}
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        // The browser's own way to dismiss a dialog, such as the back gesture on a phone.
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // The content fills the dialog, so a click on the dialog itself is one on its backdrop.
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="palette-content">
        <div className="palette-search">
          <Icon name="search" />
          <label className="visually-hidden" htmlFor={`${id}-input`}>
            Search commands
          </label>
          <input
            ref={input}
            id={`${id}-input`}
            type="text"
            role="combobox"
            aria-expanded={matches.length > 0}
            aria-controls={`${id}-list`}
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            aria-describedby={`${id}-keys`}
            autoComplete="off"
            spellCheck={false}
            placeholder="Go to a page or run a command"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
          />
        </div>

        <div id={`${id}-list`} role="listbox" aria-label="Commands" className="palette-list">
          {groups.map((group, groupIndex) => (
            <div key={group} role="group" aria-labelledby={`${id}-group-${groupIndex}`}>
              <p id={`${id}-group-${groupIndex}`} className="palette-group">
                {group}
              </p>
              {matches.map((command, index) =>
                command.group === group ? (
                  <div
                    key={command.id}
                    id={optionId(command)}
                    role="option"
                    aria-selected={index === selected}
                    className="palette-option"
                    onMouseMove={() => {
                      setSelected(index);
                    }}
                    onMouseDown={(event) => {
                      // The input keeps the focus.
                      event.preventDefault();
                    }}
                    onClick={() => {
                      run(command);
                    }}
                  >
                    <Icon name={command.icon} />
                    {command.label}
                  </div>
                ) : null,
              )}
            </div>
          ))}
        </div>

        <p role="status" className={matches.length === 0 ? "palette-empty" : "visually-hidden"}>
          {matches.length === 0
            ? "No command matches. Try the name of a page, “theme” or “sign out”."
            : plural(matches.length, "command")}
        </p>
        <p id={`${id}-keys`} className="palette-keys">
          Arrow keys to move, Enter to run, Escape to close
        </p>
      </div>
    </dialog>
  );
}
