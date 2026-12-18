import {
  ASSET_J_SHEET,
  ASSET_RAM_SHEET,
  ASSET_SIVA_SHEET,
  DEFAULT_CHANNEL_NAME,
  DEFAULT_CHANNEL_TAGLINE,
  DEFAULT_TARGET_HANDLE,
} from '@/types/studio';

export function GoogleSignInButton({
  onClick,
  loading,
  label = 'Sign in with Google',
  className = '',
}: {
  onClick: () => void;
  loading?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      className={`gsi-material-button ${className}`}
    >
      <svg
        className="h-[18px] w-[18px] shrink-0"
        viewBox="0 0 48 48"
        aria-hidden="true"
      >
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
      </svg>
      <span>{loading ? 'Signing in...' : label}</span>
    </button>
  );
}

export function StudioLoginGate({
  onSignIn,
  loading,
  error,
}: {
  onSignIn: () => void;
  loading: boolean;
  error: string | null;
}) {
  return (
    <div className="min-h-screen bg-[#F6F6F9] flex flex-col">
      <header className="w-full border-b border-border bg-white px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
        <span className="font-display text-lg font-bold tracking-tight text-foreground whitespace-nowrap shrink-0">
          {DEFAULT_CHANNEL_NAME}
        </span>
        <span className="hidden sm:inline text-xs font-mono text-muted-foreground whitespace-nowrap shrink-0">
          Upload Target: {DEFAULT_TARGET_HANDLE}
        </span>
        <GoogleSignInButton onClick={onSignIn} loading={loading} />
      </header>

      <main className="flex-1 flex flex-col items-center justify-center px-6 py-10 lg:py-14">
        <div className="w-full max-w-5xl rounded-xl border border-border bg-white overflow-hidden flex flex-col">
          <div className="bg-white grid grid-cols-1 md:grid-cols-3 gap-4 p-4 sm:p-6">
            <img
              src={ASSET_J_SHEET}
              alt="John (J) character reference sheet"
              referrerPolicy="no-referrer"
              className="w-full max-h-[320px] object-contain rounded-lg border border-border/60"
            />
            <img
              src={ASSET_RAM_SHEET}
              alt="Ram character reference sheet"
              referrerPolicy="no-referrer"
              className="w-full max-h-[320px] object-contain rounded-lg border border-border/60"
            />
            <img
              src={ASSET_SIVA_SHEET}
              alt="Siva character reference sheet"
              referrerPolicy="no-referrer"
              className="w-full max-h-[320px] object-contain rounded-lg border border-border/60"
            />
          </div>
          <div className="border-t border-border px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground bg-[#FAFAFC]">
            <span>
              {DEFAULT_CHANNEL_NAME} · {DEFAULT_CHANNEL_TAGLINE} (John, Ram &amp; Siva)
            </span>
            <span className="font-mono text-foreground">
              {DEFAULT_TARGET_HANDLE} · 16:9 H.264 / AAC
            </span>
          </div>
        </div>
        {error && (
          <p className="mt-4 text-xs text-red-700 text-center max-w-lg" role="alert">
            {error}
          </p>
        )}
      </main>
    </div>
  );
}
