/**
 * Site configuration. The repository is private for now: leave `REPO_URL`
 * empty and the About page shows no link. Set it (or `VITE_REPO_URL` at build
 * time) when the repo goes public.
 */
export const REPO_URL: string = (import.meta.env?.VITE_REPO_URL as string | undefined) ?? "";
