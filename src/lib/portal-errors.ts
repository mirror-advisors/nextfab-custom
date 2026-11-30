// Fixed messages for portal pages. Pages get a short code in ?error= and look it up here,
// so a link can never put its own text on a NextFab page.
export const REQUEST_ERRORS = {
  pending: "You already have a request like this with Member Services. They'll reply on your home page.",
  plan: "Please pick a plan.",
  pick: "Please pick someone from your group.",
  failed: "Something went wrong sending your request. Please try again, or contact Member Services.",
} as const;
export type RequestErrorCode = keyof typeof REQUEST_ERRORS;

/** The message for an ?error= code, or null for anything unknown. */
export const requestError = (code: string | undefined): string | null =>
  code && Object.hasOwn(REQUEST_ERRORS, code) ? REQUEST_ERRORS[code as RequestErrorCode] : null;
