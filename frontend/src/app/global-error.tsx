"use client";

/** The last-resort error page (the root layout itself failed): plain markup, no app styles are guaranteed to be loaded. */
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return <html lang="en"><body><main id="main"><h1>Something went wrong</h1><p>TWINS could not be shown. Nothing was changed.</p><button type="button" onClick={reset}>Try again</button></main></body></html>;
}
