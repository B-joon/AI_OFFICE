import { create } from 'zustand';
import { api, ApiError } from '../lib/api';

interface AuthState {
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
}

interface AuthActions {
  login: (accessCode: string) => Promise<void>;
  logout: () => void;
  verifyToken: () => Promise<boolean>;
  clearError: () => void;
}

export const useAuthStore = create<AuthState & AuthActions>((set) => ({
  token: localStorage.getItem('auth_token'),
  isAuthenticated: false,
  isLoading: false,
  error: null,

  login: async (accessCode: string) => {
    set({ isLoading: true, error: null });
    try {
      const { token } = await api.post<{ token: string }>('/auth/login', { accessCode });
      localStorage.setItem('auth_token', token);
      set({ token, isAuthenticated: true, isLoading: false });
    } catch (err) {
      const message =
        err instanceof ApiError && err.status === 429
          ? 'Please try again later'
          : 'Invalid access code';
      set({ isLoading: false, error: message });
    }
  },

  logout: () => {
    localStorage.removeItem('auth_token');
    set({ token: null, isAuthenticated: false });
  },

  verifyToken: async () => {
    const token = localStorage.getItem('auth_token');
    if (!token) {
      set({ isAuthenticated: false });
      return false;
    }
    try {
      await api.post<{ valid: boolean }>('/auth/verify');
      set({ isAuthenticated: true, token });
      return true;
    } catch {
      localStorage.removeItem('auth_token');
      set({ token: null, isAuthenticated: false });
      return false;
    }
  },

  clearError: () => set({ error: null }),
}));
