import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/authStore';

export function LoginPage() {
  const [code, setCode] = useState('');
  const { login, isLoading, error, isAuthenticated, clearError } = useAuthStore();
  const navigate = useNavigate();

  // Redirect if already authenticated
  if (isAuthenticated) {
    navigate('/', { replace: true });
    return null;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim() || isLoading) return;
    await login(code);
    // Navigation handled by AuthGuard on re-render
    if (useAuthStore.getState().isAuthenticated) {
      navigate('/', { replace: true });
    }
  };

  return (
    <div className="flex h-screen items-center justify-center bg-[var(--color-bg)]">
      <div className="w-full max-w-sm rounded-xl bg-[var(--color-surface)] p-8 shadow-2xl">
        <h1 className="mb-2 text-center text-2xl font-bold text-[var(--color-text)]">
          AI Agent Office
        </h1>
        <p className="mb-6 text-center text-sm text-[var(--color-text-muted)]">
          Enter your access code to continue
        </p>

        <form onSubmit={handleSubmit}>
          <input
            type="password"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              if (error) clearError();
            }}
            placeholder="Access Code"
            autoFocus
            className="mb-4 w-full rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-4 py-3 text-[var(--color-text)] placeholder-[var(--color-text-muted)] outline-none transition focus:border-[var(--color-primary)]"
          />

          {error && (
            <p className="mb-4 text-center text-sm text-[var(--color-danger)]">{error}</p>
          )}

          <button
            type="submit"
            disabled={isLoading || !code.trim()}
            className="w-full rounded-lg bg-[var(--color-primary)] px-4 py-3 font-medium text-white transition hover:bg-[var(--color-primary-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoading ? 'Signing in...' : 'Login'}
          </button>
        </form>
      </div>
    </div>
  );
}
