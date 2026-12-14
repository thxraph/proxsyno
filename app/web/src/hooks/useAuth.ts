import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { loadFilesRoot } from '../lib/paths';
import type { AuthResponse, LoginResponse, User } from '../lib/types';

const ME_KEY = ['auth', 'me'] as const;

// Fetches the current session. Does NOT redirect on 401 (returns null instead),
// so route guards can decide what to do.
export function useMe() {
  return useQuery<User | null>({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        const res = await api.get<AuthResponse>('/auth/me', { noAuthRedirect: true });
        await loadFilesRoot(); // before any file page mounts with the default root
        return res.user;
      } catch {
        return null;
      }
    },
    staleTime: 30_000,
    retry: false,
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (creds: { username: string; password: string }) =>
      api.post<LoginResponse>('/auth/login', creds, { noAuthRedirect: true }),
    onSuccess: (data) => {
      // Only a full session response carries the user; a 2FA challenge does not.
      if ('user' in data) {
        void loadFilesRoot();
        qc.setQueryData(ME_KEY, data.user);
      }
    },
  });
}

// Second step of a 2FA login: exchange the pending token + code for a session.
export function useVerifyTotp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { pendingToken: string; code: string }) =>
      api.post<AuthResponse>('/auth/login/totp', body, { noAuthRedirect: true }),
    onSuccess: (data) => {
      void loadFilesRoot();
      qc.setQueryData(ME_KEY, data.user);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<void>('/auth/logout'),
    onSuccess: () => {
      qc.setQueryData(ME_KEY, null);
      qc.clear();
    },
  });
}
