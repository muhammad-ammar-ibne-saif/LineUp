/** Read on every use, so one build runs in every environment. */
export const apiUrl = (path: string) => new URL(path, process.env.API_URL ?? "http://127.0.0.1:4000");
