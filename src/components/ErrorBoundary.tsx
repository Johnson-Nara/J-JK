import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID } from '@/lib/firebase';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  isQuota: boolean;
  isSpecificDailyQuota: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      message: '',
      isQuota: false,
      isSpecificDailyQuota: false,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const raw = error?.message || 'An unexpected error occurred.';
    let friendly = raw;
    try {
      const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
      if (parsed.error) {
        friendly = `${parsed.error}${parsed.path ? ` (${parsed.operationType || 'op'} on ${parsed.path})` : ''}`;
      }
    } catch {
      // Plain error message
    }
    const isQuota = /quota exceeded/i.test(friendly);
    const isSpecificDailyQuota = /Free daily .* \(free tier database\)/i.test(friendly);
    return {
      hasError: true,
      message: friendly,
      isQuota,
      isSpecificDailyQuota,
    };
  }

  componentDidCatch(error: Error): void {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    const upgradeUrl = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/databases/${FIRESTORE_DATABASE_ID}/data?openUpgradeDialog=true`;
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="w-full max-w-lg rounded-xl border border-border bg-white p-8">
          <div className="flex items-center gap-3 text-red-700">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <h1 className="font-display text-lg font-semibold text-foreground">
              {this.state.isQuota ? 'Firestore Daily Quota Reached' : 'Something went wrong'}
            </h1>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            {this.state.message}
          </p>
          {this.state.isQuota && (
            <p className="mt-3 text-sm text-muted-foreground">
              Daily free-tier quotas reset at midnight Pacific time.
              {this.state.isSpecificDailyQuota && (
                <>
                  {' '}
                  <a
                    href={upgradeUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-primary underline"
                  >
                    Manage database plan in Firebase Console
                  </a>
                </>
              )}
            </p>
          )}
          <div className="mt-6 flex items-center gap-3">
            <Button
              onClick={() => {
                this.setState({ hasError: false, message: '', isQuota: false, isSpecificDailyQuota: false });
              }}
            >
              <RotateCcw className="h-4 w-4" />
              Try again
            </Button>
            <Button variant="outline" onClick={() => window.location.reload()}>
              Reload studio
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
