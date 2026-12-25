import { configure } from "@testing-library/react";

/**
 * How long a test waits for something to appear. The library's default of one second is met
 * easily on an idle machine and missed now and then when the whole check runs at once, which
 * fails a test that is right. Waiting longer changes nothing for a test that passes, and a
 * test that fails still fails: it only takes longer to say so.
 */
const WAIT_TIMEOUT_MS = 4_000;

/*
 * jsdom knows the dialog element and not its methods, and it lays nothing out, so it cannot
 * scroll. These stand in for the browser: the focus, the keys and what is shown are our own code.
 */
HTMLDialogElement.prototype.showModal = function showModal(): void {
  this.open = true;
};
HTMLDialogElement.prototype.close = function close(): void {
  this.open = false;
};
Element.prototype.scrollIntoView = () => undefined;

configure({ asyncUtilTimeout: WAIT_TIMEOUT_MS });
