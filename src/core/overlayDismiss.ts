export interface ClickDismissState {
  ignoreHeld: boolean;
}

/** A click hides the overlay only when the button was not already held as the overlay appeared. */
export function noteOverlayClick(state: ClickDismissState, leftDown: boolean): { hide: boolean; state: ClickDismissState } {
  if (!leftDown) return { hide: false, state: { ignoreHeld: false } };
  if (state.ignoreHeld) return { hide: false, state };
  return { hide: true, state };
}

export function clickDismissStart(leftDownWhenShown: boolean): ClickDismissState {
  return { ignoreHeld: leftDownWhenShown };
}
