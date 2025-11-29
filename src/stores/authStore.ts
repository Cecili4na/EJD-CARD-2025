/**
 * Auth Store - Zustand
 * 
 * Centraliza estado de autenticação com cache seguro e persistência.
 * Usa sessionStorage para segurança (limpa ao fechar navegador).
 */

import { create } from 'zustand'
import { persist, createJSONStorage, devtools } from 'zustand/middleware'

// ============================================
// Types
// ============================================

export type UserRole = 'admin' | 'lojinha' | 'lanchonete' | 'comunicacao' | 'servico' | 'encontrista'

export interface User {
  id: string
  email: string
  name?: string | null
  role: UserRole
}

interface SessionCache {
  session: any
  timestamp: number
}

interface ProfileCache {
  user: User
  timestamp: number
}

interface AuthState {
  // Estado principal
  user: User | null
  isLoading: boolean
  isInitialized: boolean
  
  // Caches
  sessionCache: SessionCache | null
  profileCache: ProfileCache | null
  
  // Controle de requisições pendentes (para deduplicação)
  _pendingSessionRequest: Promise<any> | null
  _pendingProfileRequest: Promise<User | null> | null
}

interface AuthActions {
  // Actions básicas
  setUser: (user: User | null) => void
  setLoading: (loading: boolean) => void
  setInitialized: (initialized: boolean) => void
  
  // Cache de sessão
  getCachedSession: () => SessionCache | null
  setCachedSession: (session: any) => void
  isSessionValid: () => boolean
  
  // Cache de perfil
  getCachedProfile: () => User | null
  setCachedProfile: (user: User) => void
  isProfileValid: () => boolean
  
  // Controle de requisições pendentes
  setPendingSessionRequest: (promise: Promise<any> | null) => void
  getPendingSessionRequest: () => Promise<any> | null
  setPendingProfileRequest: (promise: Promise<User | null> | null) => void
  getPendingProfileRequest: () => Promise<User | null> | null
  
  // Invalidação
  invalidateSession: () => void
  invalidateProfile: () => void
  
  // Reset completo (logout)
  reset: () => void
}

type AuthStore = AuthState & AuthActions

// ============================================
// Constants
// ============================================

const SESSION_CACHE_TTL = 10000  // 10 segundos
const PROFILE_CACHE_TTL = 60000 // 60 segundos (aumentado para reduzir chamadas)

// Storage seguro para SSR (sessionStorage só existe no browser)
const isBrowser = typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined'
const memoryStorage = (() => {
  let store: Record<string, string> = {}
  return {
    getItem: (name: string) => store[name] ?? null,
    setItem: (name: string, value: string) => { store[name] = value },
    removeItem: (name: string) => { delete store[name] },
  }
})()

// ============================================
// Store
// ============================================

export const useAuthStore = create<AuthStore>()(
  devtools(
    persist(
      (set, get) => ({
        // Estado inicial
        user: null,
        isLoading: true,
        isInitialized: false,
        sessionCache: null,
        profileCache: null,
        _pendingSessionRequest: null,
        _pendingProfileRequest: null,
        
        // Actions básicas
        setUser: (user) => set({ user }, false, 'setUser'),
        setLoading: (isLoading) => set({ isLoading }, false, 'setLoading'),
        setInitialized: (isInitialized) => set({ isInitialized }, false, 'setInitialized'),
        
        // Cache de sessão
        getCachedSession: () => {
          const { sessionCache } = get()
          if (sessionCache && Date.now() - sessionCache.timestamp < SESSION_CACHE_TTL) {
            return sessionCache
          }
          return null
        },
        
        setCachedSession: (session) => set({ 
          sessionCache: { session, timestamp: Date.now() } 
        }, false, 'setCachedSession'),
        
        isSessionValid: () => {
          const { sessionCache } = get()
          return !!(sessionCache && Date.now() - sessionCache.timestamp < SESSION_CACHE_TTL)
        },
        
        // Cache de perfil
        getCachedProfile: () => {
          const { profileCache } = get()
          if (profileCache && Date.now() - profileCache.timestamp < PROFILE_CACHE_TTL) {
            return profileCache.user
          }
          return null
        },
        
        setCachedProfile: (user) => set({ 
          profileCache: { user, timestamp: Date.now() },
          user // Também atualiza o user principal
        }, false, 'setCachedProfile'),
        
        isProfileValid: () => {
          const { profileCache } = get()
          return !!(profileCache && Date.now() - profileCache.timestamp < PROFILE_CACHE_TTL)
        },
        
        // Controle de requisições pendentes (não persistido)
        setPendingSessionRequest: (promise) => set({ _pendingSessionRequest: promise }, false, 'setPendingSessionRequest'),
        getPendingSessionRequest: () => get()._pendingSessionRequest,
        setPendingProfileRequest: (promise) => set({ _pendingProfileRequest: promise }, false, 'setPendingProfileRequest'),
        getPendingProfileRequest: () => get()._pendingProfileRequest,
        
        // Invalidação
        invalidateSession: () => set({ sessionCache: null }, false, 'invalidateSession'),
        invalidateProfile: () => set({ profileCache: null }, false, 'invalidateProfile'),
        
        // Reset completo
        reset: () => set({ 
          user: null, 
          isLoading: false, 
          isInitialized: true,
          sessionCache: null,
          profileCache: null,
          _pendingSessionRequest: null,
          _pendingProfileRequest: null,
        }, false, 'reset'),
      }),
      {
        name: 'ejd-auth-storage',
        storage: createJSONStorage(() => sessionStorage),
        // Persistir apenas dados essenciais (não estados de loading ou promises)
        partialize: (state) => ({ 
          user: state.user,
          profileCache: state.profileCache,
          // Não persistir sessionCache (token pode expirar)
          // Não persistir _pending* (são promises, não serializáveis)
          // Não persistir isLoading/isInitialized (estados transitórios)
        }),
      }
    ),
    { 
      name: 'AuthStore',
      enabled: import.meta.env.DEV // DevTools apenas em desenvolvimento
    }
  )
)

// ============================================
// Seletores (para performance - evita re-renders)
// ============================================

export const useUser = () => useAuthStore((state) => state.user)
export const useIsLoading = () => useAuthStore((state) => state.isLoading)
export const useIsInitialized = () => useAuthStore((state) => state.isInitialized)
export const useUserRole = () => useAuthStore((state) => state.user?.role)

// ============================================
// Funções utilitárias (para uso fora de componentes)
// ============================================

export const getAuthStore = () => useAuthStore.getState()
export const subscribeToAuth = (callback: (state: AuthStore) => void) => 
  useAuthStore.subscribe(callback)

