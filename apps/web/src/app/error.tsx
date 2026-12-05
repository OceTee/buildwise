'use client';

/** A page that failed: never blamed on the connection, and a way out when something saved on this device keeps failing. */
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="stack" style={{ maxWidth: '40rem' }} role="alert">
      <h1>Something went wrong on this page</h1>
      <p>Try again. If it keeps happening, start afresh: this clears the build you have in progress on this device (your account and anything you saved to it are kept).</p>
      <div className="row wrap">
        <button type="button" className="btn btn-primary" onClick={reset}>Try again</button>
        <button type="button" className="btn" onClick={() => { try { localStorage.removeItem('bw-build-v1'); } catch { /* storage may be off */ } window.location.reload(); }}>Start afresh</button>
      </div>
    </div>
  );
}
