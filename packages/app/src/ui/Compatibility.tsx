export function Compatibility({
  reason,
  message,
}: {
  reason: 'unsupported' | 'error';
  message?: string;
}) {
  return (
    <div className="compat" data-testid="compat">
      <div className="card">
        <h1>{reason === 'unsupported' ? 'Linseed needs WebGPU' : 'The studio could not start'}</h1>
        {reason === 'unsupported' ? (
          <>
            <p>
              Linseed simulates oil paint on the GPU. This browser does not expose WebGPU, so the
              physical engine cannot run here — and we would rather tell you than fake it.
            </p>
            <ul>
              <li>
                <b>iPhone / iPad:</b> iOS 26 or iPadOS 26 with Safari 26 (or later).
              </li>
              <li>
                <b>Mac:</b> Safari 26, or Chrome 113+.
              </li>
              <li>
                <b>Windows / Android:</b> Chrome 113+ or Edge 113+.
              </li>
            </ul>
            <p>
              Open this page in one of those browsers and add it to your Home Screen for the
              full-screen studio.
            </p>
          </>
        ) : (
          <>
            <p>WebGPU is available but the engine failed to initialise.</p>
            {message && (
              <p>
                <code>{message}</code>
              </p>
            )}
            <p>
              Reload the page. If it persists, the device may be low on GPU memory or the adapter
              was lost.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
