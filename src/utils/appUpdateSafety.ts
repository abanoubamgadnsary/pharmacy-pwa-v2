const blockedReasons = new Set<string>();

export const APP_UPDATE_SAFETY_EVENT = "medisol:app-update-safety";

export function setAppUpdateBlocked(reason: string, blocked: boolean): void {
  if (blocked) blockedReasons.add(reason);
  else blockedReasons.delete(reason);
  window.dispatchEvent(new Event(APP_UPDATE_SAFETY_EVENT));
}

export function isAppUpdateBlocked(): boolean {
  return blockedReasons.size > 0;
}
