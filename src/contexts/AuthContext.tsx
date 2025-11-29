/**
 * AuthContext - Refatorado com Zustand
 * 
 * O estado real fica no Zustand store.
 * Este contexto apenas expõe a API e faz a inicialização.
 */

import React, { createContext, useContext, useEffect, useRef } from 'react'
import { auth } from '../lib/auth-client'
import { api } from '../lib/api-client'
import { 
  useAuthStore, 
  useUser, 
  useIsLoading, 
  getAuthStore,
  type User,
  type UserRole 
} from '../stores/authStore'

// ============================================
// Types
// ============================================

interface AuthContextType {
  user: User | null
  isLoading: boolean
  login: (email: string, password: string) => Promise<void>
  loginWithGoogle: () => Promise<void>
  register: (email: string, password: string, name: string) => Promise<void>
  logout: () => Promise<void>
}

// ============================================
// Context
// ============================================

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export const useAuth = () => {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}

// ============================================
// Helper: Carregar perfil do usuário
// ============================================

async function loadUserProfile(userId: string, authUserData: any): Promise<User | null> {
  const store = getAuthStore()
  
  // 1. Verificar cache de perfil no Zustand
  const cachedProfile = store.getCachedProfile()
  if (cachedProfile && cachedProfile.id === userId) {
    return cachedProfile
  }
  
  // 2. Verificar se já existe requisição pendente (deduplicação)
  const pendingRequest = store.getPendingProfileRequest()
  if (pendingRequest) {
    return pendingRequest
  }
  
  // 3. Criar usuário básico como fallback
  const basicUser: User = {
    id: authUserData.id,
    email: authUserData.email || '',
    name: authUserData.user_metadata?.name || null,
    role: 'encontrista' as UserRole,
  }
  
  // 4. Fazer requisição e cachear
  const promise = (async (): Promise<User | null> => {
    try {
      const response = await api.getUserProfile()
      
      if (!response.success || !response.data) {
        store.setCachedProfile(basicUser)
        return basicUser
      }

      const fullUser: User = {
        id: response.data.id,
        email: response.data.email || authUserData.email || '',
        name: response.data.name || authUserData.user_metadata?.name || null,
        role: (response.data.role as UserRole) || 'encontrista',
      }
      
      store.setCachedProfile(fullUser)
      return fullUser
    } catch (error) {
      console.error('Error loading user profile:', error)
      store.setCachedProfile(basicUser)
      return basicUser
    } finally {
      store.setPendingProfileRequest(null)
    }
  })()
  
  store.setPendingProfileRequest(promise)
  return promise
}

// ============================================
// Provider
// ============================================

interface AuthProviderProps {
  children: React.ReactNode
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  // Usar seletores do Zustand para evitar re-renders
  const user = useUser()
  const isLoading = useIsLoading()
  const store = useAuthStore()
  
  // Ref para evitar dupla inicialização
  const initRef = useRef(false)

  // ============================================
  // Inicialização única
  // ============================================
  useEffect(() => {
    // Evitar dupla execução (StrictMode)
    if (initRef.current) return
    initRef.current = true
    
    const init = async () => {
      const store = getAuthStore()
      
      try {
        // Se já está inicializado e tem user, não precisa fazer nada
        if (store.isInitialized && store.user) {
          store.setLoading(false)
          return
        }
        
        // Verificar se já temos user no store (persistido do sessionStorage)
        // E se o cache de perfil ainda é válido
        if (store.user && store.isProfileValid()) {
          store.setLoading(false)
          store.setInitialized(true)
          return
        }
        
        // Buscar sessão (com cache do Zustand)
        const { data } = await auth.getSession()
        
        if (!data.session?.user) {
          // Sem sessão - reset e terminar
          store.reset()
          return
        }
        
        // ✅ Carregar perfil ANTES de terminar loading (evita flash!)
        const userProfile = await loadUserProfile(
          data.session.user.id, 
          data.session.user
        )
        
        store.setUser(userProfile)
        store.setLoading(false)
        store.setInitialized(true)
        
      } catch (e) {
        console.error('Auth init error:', e)
        store.reset()
      }
    }
    
    void init()

    // Listener para mudanças de auth (login/logout em outras abas, token refresh)
    const { data: sub } = auth.onAuthStateChange(async (event, session) => {
      const store = getAuthStore()
      
      // Ignorar evento inicial (já tratamos no init)
      if (event === 'INITIAL_SESSION') return
      
      // Ignorar TOKEN_REFRESHED se já temos user válido
      if (event === 'TOKEN_REFRESHED' && store.user && store.isProfileValid()) {
        // Apenas atualizar cache de sessão
        store.setCachedSession(session)
        return
      }
      
      try {
        if (!session?.user) {
          // Logout
          store.reset()
          return
        }
        
        // Login ou mudança significativa - atualizar perfil
        // Invalidar cache para forçar nova busca
        store.invalidateProfile()
        const userProfile = await loadUserProfile(session.user.id, session.user)
        store.setUser(userProfile)
        store.setLoading(false)
        store.setInitialized(true)
      } catch (e) {
        console.error('handleAuthChange error:', e)
      }
    })
    
    return () => {
      sub.subscription.unsubscribe()
    }
  }, [])

  // ============================================
  // Actions
  // ============================================
  
  const login = async (email: string, password: string) => {
    const store = getAuthStore()
    const cleanEmail = (email || '').trim().toLowerCase()
    
    // Invalidar caches
    store.invalidateSession()
    store.invalidateProfile()
    
    const { error, data } = await auth.signInWithPassword({ email: cleanEmail, password })
    if (error) throw error
    
    if (!data.session?.user) return
    
    // Carregar perfil completo
    const userProfile = await loadUserProfile(data.session.user.id, data.session.user)
    store.setUser(userProfile)
    store.setLoading(false)
  }

  const register = async (email: string, password: string, name: string) => {
    const cleanEmail = (email || '').trim().toLowerCase()
    const { error } = await auth.signUp({
      email: cleanEmail,
      password,
      options: { data: { name } }
    })
    if (error) {
      const anyErr: any = error
      if (anyErr?.code === 'user_already_exists' || anyErr?.message === 'User already registered') {
        throw new Error('Email já cadastrado')
      }
      throw new Error(anyErr?.message || 'Erro no cadastro')
    }
  }

  const loginWithGoogle = async () => {
    const store = getAuthStore()
    
    // Invalidar caches
    store.invalidateSession()
    store.invalidateProfile()
    
    const { error } = await auth.signInWithGoogle()
    if (error) throw error
    // O redirecionamento será feito automaticamente pelo Supabase após o OAuth
  }

  const logout = async () => {
    const store = getAuthStore()
    
    // Reset do store (limpa tudo)
    store.reset()
    
    await auth.signOut()
    // O redirecionamento será feito automaticamente pelo __root.tsx
  }

  // ============================================
  // Context Value
  // ============================================
  
  const value: AuthContextType = {
    user,
    isLoading,
    login,
    loginWithGoogle,
    register,
    logout,
  }

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  )
}

// Re-export types
export type { User, UserRole }
