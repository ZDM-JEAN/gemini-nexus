// Calls from restore messages and completed imports can arrive without a user gesture.
export function focusPrompt(input) {
    if (navigator.userActivation?.isActive === false) return;
    input?.focus();
}
