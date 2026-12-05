/**
 * Reads the Steam Web API key from the environment at call time.
 * Run Node with `--env-file-if-exists=.env` to load it from a gitignored .env.
 * The key is returned to the caller only; never log it.
 */
export function envApiKey(variable = 'STEAM_API_KEY'): () => Promise<string> {
  return () => {
    const key = process.env[variable]?.trim() ?? ''
    return Promise.resolve(key)
  }
}
