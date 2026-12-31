/** A hint for routing unresolved links. The host checks the actual file and workspace. */
export function looksLikeMossWorkspacePath(path: string): boolean {
  return /\/Moss\/(?:Notes\/(?!External\/)|Trash\/)/.test(path);
}
