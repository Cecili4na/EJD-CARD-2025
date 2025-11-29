import React, { useEffect, useState, useRef, useMemo } from 'react'
import { usePermissions } from '../../hooks/usePermissions'
import { api } from '../../lib/api-client'

interface Transaction {
  id: string
  card_id: string
  amount: string
  type: 'credit' | 'debit'
  description: string
  created_by: string | null
  created_at: string
  user_name: string | null
  card_number: string | null
}

// Formatar tempo relativo
function timeAgo(dateString: string): string {
  const date = new Date(dateString)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffSec = Math.floor(diffMs / 1000)
  const diffMin = Math.floor(diffSec / 60)
  const diffHour = Math.floor(diffMin / 60)
  const diffDay = Math.floor(diffHour / 24)

  if (diffSec < 10) return 'agora'
  if (diffSec < 60) return `${diffSec}s`
  if (diffMin < 60) return `${diffMin}min`
  if (diffHour < 24) return `${diffHour}h`
  return `${diffDay}d`
}

// Formatar valor monetário
function formatCurrency(value: string | number): string {
  const num = typeof value === 'string' ? parseFloat(value) : value
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

// Componente de Heartbeat animado
const Heartbeat: React.FC<{ isActive: boolean }> = ({ isActive }) => (
  <div className="relative flex items-center justify-center">
    <div className={`w-3 h-3 rounded-full ${isActive ? 'bg-emerald-500' : 'bg-emerald-400'}`}>
      {isActive && (
        <>
          <span className="absolute inset-0 rounded-full bg-emerald-400 animate-ping opacity-75" />
          <span className="absolute inset-0 rounded-full bg-emerald-300 animate-pulse" />
        </>
      )}
    </div>
  </div>
)

// Componente de barra de progresso para countdown
const CountdownBar: React.FC<{ progress: number; isFetching: boolean }> = ({ progress, isFetching }) => (
  <div className="h-1 bg-slate-200 rounded-full overflow-hidden">
    <div 
      className={`h-full transition-all duration-200 ${isFetching ? 'bg-cyan-500 animate-pulse' : 'bg-emerald-500'}`}
      style={{ width: `${progress}%` }}
    />
  </div>
)

const MonitoringPage: React.FC = () => {
  const { canManageUsers } = usePermissions()
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [loading, setLoading] = useState(true)
  const [isFetching, setIsFetching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastUpdate, setLastUpdate] = useState<Date>(new Date())
  const [newTransactionIds, setNewTransactionIds] = useState<Set<string>>(new Set())
  const [countdown, setCountdown] = useState(5)
  const previousIdsRef = useRef<Set<string>>(new Set())
  const intervalRef = useRef<number | null>(null)
  const countdownRef = useRef<number | null>(null)

  // Estatísticas calculadas
  const stats = useMemo(() => {
    if (transactions.length === 0) {
      return { totalCredits: 0, totalDebits: 0, netFlow: 0, count: 0, last5min: 0 }
    }

    const now = new Date()
    const fiveMinAgo = new Date(now.getTime() - 5 * 60 * 1000)

    let totalCredits = 0
    let totalDebits = 0
    let last5min = 0

    transactions.forEach(t => {
      const amount = parseFloat(t.amount)
      if (t.type === 'credit') {
        totalCredits += amount
      } else {
        totalDebits += Math.abs(amount)
      }
      if (new Date(t.created_at) > fiveMinAgo) {
        last5min++
      }
    })

    return {
      totalCredits,
      totalDebits,
      netFlow: totalCredits - totalDebits,
      count: transactions.length,
      last5min
    }
  }, [transactions])

  const fetchTransactions = async () => {
    setIsFetching(true)
    try {
      const response = await api.listTransactions()
      if (response.success && response.data) {
        const newData = response.data as Transaction[]
        
        // Detectar novas transações
        const newIds = new Set(newData.map(t => t.id))
        const brandNew = new Set<string>()
        newIds.forEach(id => {
          if (!previousIdsRef.current.has(id)) {
            brandNew.add(id)
          }
        })
        
        if (brandNew.size > 0 && previousIdsRef.current.size > 0) {
          setNewTransactionIds(brandNew)
          // Limpar animação após 3s
          setTimeout(() => setNewTransactionIds(new Set()), 3000)
        }
        
        previousIdsRef.current = newIds
        setTransactions(newData)
        setLastUpdate(new Date())
        setError(null)
      } else {
        setError(response.error || 'Erro ao buscar transações')
      }
    } catch (err: any) {
      setError(err.message || 'Erro ao buscar transações')
    } finally {
      setLoading(false)
      setIsFetching(false)
      setCountdown(5) // Reset countdown
    }
  }

  useEffect(() => {
    fetchTransactions()
    
    // Polling a cada 5 segundos
    intervalRef.current = window.setInterval(fetchTransactions, 5000)

    // Countdown timer (atualiza a cada 100ms para animação suave)
    countdownRef.current = window.setInterval(() => {
      setCountdown(prev => Math.max(0, prev - 0.1))
    }, 100)

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current)
      if (countdownRef.current) clearInterval(countdownRef.current)
    }
  }, [])

  if (!canManageUsers) {
    return (
      <div className="bg-white/80 backdrop-blur-sm rounded-2xl shadow-2xl border border-red-200 p-8 text-center">
        <div className="text-6xl mb-4">🚫</div>
        <h2 className="text-2xl font-bold text-red-600 mb-4">Acesso Negado</h2>
        <p className="text-gray-600">Você não tem permissão para acessar esta área.</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white/90 backdrop-blur-sm rounded-2xl shadow-xl border border-emerald-200 p-6 relative overflow-hidden">
        {/* Efeito de onda sutil no fundo */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-1/2 -left-1/2 w-full h-full bg-gradient-to-br from-emerald-100/50 to-transparent rounded-full animate-pulse" style={{ animationDuration: '3s' }} />
          <div className="absolute -bottom-1/2 -right-1/2 w-full h-full bg-gradient-to-tl from-cyan-100/50 to-transparent rounded-full animate-pulse" style={{ animationDuration: '4s', animationDelay: '1s' }} />
        </div>

        <div className="relative z-10">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-emerald-100 rounded-xl flex items-center justify-center relative">
                <span className="text-2xl">📡</span>
                {/* Ondas de sinal */}
                <div className="absolute -right-1 -top-1">
                  <div className="flex gap-0.5">
                    <div className="w-1 h-2 bg-emerald-400 rounded-full animate-pulse" style={{ animationDelay: '0ms' }} />
                    <div className="w-1 h-3 bg-emerald-500 rounded-full animate-pulse" style={{ animationDelay: '150ms' }} />
                    <div className="w-1 h-4 bg-emerald-600 rounded-full animate-pulse" style={{ animationDelay: '300ms' }} />
                  </div>
                </div>
              </div>
              <div>
                <h1 className="text-2xl font-bold text-slate-800">Acompanhar</h1>
                <p className="text-slate-500 text-sm">Pulso do sistema em tempo real</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              {/* Indicador LIVE com heartbeat */}
              <div className="flex items-center gap-2 px-3 py-1.5 bg-emerald-100 rounded-lg border border-emerald-300">
                <Heartbeat isActive={!isFetching} />
                <span className="text-emerald-700 text-sm font-medium">LIVE</span>
              </div>
              
              {/* Contador e horário */}
              <div className="text-right">
                <div className="text-slate-500 text-xs">
                  {lastUpdate.toLocaleTimeString('pt-BR')}
                </div>
                <div className="text-slate-400 text-xs">
                  {isFetching ? (
                    <span className="text-cyan-600 animate-pulse">Atualizando...</span>
                  ) : (
                    `${Math.ceil(countdown)}s`
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Barra de progresso do countdown */}
          <div className="mb-4">
            <CountdownBar progress={(countdown / 5) * 100} isFetching={isFetching} />
          </div>

          {/* Stats Cards */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div className={`bg-slate-50 rounded-xl p-4 border border-slate-200 transition-all duration-300 ${isFetching ? 'opacity-70' : ''}`}>
              <div className="text-slate-500 text-xs uppercase tracking-wide mb-1">Transações</div>
              <div className="text-2xl font-bold text-slate-800 tabular-nums">{stats.count}</div>
            </div>
            <div className={`bg-cyan-50 rounded-xl p-4 border border-cyan-200 transition-all duration-300 ${isFetching ? 'opacity-70' : ''} ${stats.last5min > 0 ? 'ring-2 ring-cyan-300 ring-opacity-50' : ''}`}>
              <div className="text-slate-500 text-xs uppercase tracking-wide mb-1 flex items-center gap-1">
                Últimos 5min
                {stats.last5min > 0 && <span className="w-1.5 h-1.5 bg-cyan-500 rounded-full animate-pulse" />}
              </div>
              <div className="text-2xl font-bold text-cyan-600 tabular-nums">{stats.last5min}</div>
            </div>
            <div className={`bg-emerald-50 rounded-xl p-4 border border-emerald-200 transition-all duration-300 ${isFetching ? 'opacity-70' : ''}`}>
              <div className="text-slate-500 text-xs uppercase tracking-wide mb-1 flex items-center gap-1">
                Créditos
                <span className="text-emerald-500">↑</span>
              </div>
              <div className="text-xl font-bold text-emerald-600 tabular-nums">{formatCurrency(stats.totalCredits)}</div>
            </div>
            <div className={`bg-rose-50 rounded-xl p-4 border border-rose-200 transition-all duration-300 ${isFetching ? 'opacity-70' : ''}`}>
              <div className="text-slate-500 text-xs uppercase tracking-wide mb-1 flex items-center gap-1">
                Débitos
                <span className="text-rose-500">↓</span>
              </div>
              <div className="text-xl font-bold text-rose-600 tabular-nums">{formatCurrency(stats.totalDebits)}</div>
            </div>
            <div className={`rounded-xl p-4 border transition-all duration-300 ${isFetching ? 'opacity-70' : ''} ${stats.netFlow >= 0 ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'}`}>
              <div className="text-slate-500 text-xs uppercase tracking-wide mb-1">Fluxo Líquido</div>
              <div className={`text-xl font-bold tabular-nums ${stats.netFlow >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                {formatCurrency(stats.netFlow)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Transactions Table */}
      <div className="bg-white/90 backdrop-blur-sm rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/50 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-800">Transações Recentes</h2>
            <p className="text-sm text-slate-500">Atualiza automaticamente a cada 5 segundos</p>
          </div>
          {isFetching && !loading && (
            <div className="flex items-center gap-2 text-cyan-600">
              <div className="w-4 h-4 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin" />
              <span className="text-sm">Sincronizando...</span>
            </div>
          )}
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <div className="flex flex-col items-center gap-4">
              {/* Spinner com múltiplas camadas */}
              <div className="relative">
                <div className="w-16 h-16 border-4 border-emerald-200 rounded-full" />
                <div className="absolute inset-0 w-16 h-16 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin" />
                <div className="absolute inset-2 w-12 h-12 border-4 border-cyan-300 border-b-transparent rounded-full animate-spin" style={{ animationDirection: 'reverse', animationDuration: '0.8s' }} />
              </div>
              <span className="text-slate-500">Carregando transações...</span>
              {/* Dots animados */}
              <div className="flex gap-1">
                <div className="w-2 h-2 bg-emerald-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                <div className="w-2 h-2 bg-emerald-500 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                <div className="w-2 h-2 bg-emerald-600 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
              </div>
            </div>
          </div>
        ) : error ? (
          <div className="flex items-center justify-center py-20">
            <div className="text-center">
              <div className="text-4xl mb-2">⚠️</div>
              <p className="text-red-600">{error}</p>
            </div>
          </div>
        ) : transactions.length === 0 ? (
          <div className="flex items-center justify-center py-20">
            <div className="text-center">
              <div className="text-4xl mb-2 animate-bounce">📭</div>
              <p className="text-slate-500">Nenhuma transação encontrada</p>
              <p className="text-slate-400 text-sm mt-1">Aguardando atividade...</p>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-slate-100/80">
                  <th className="px-4 py-3 text-left text-xs font-semibold text-slate-600 uppercase tracking-wider">Tempo</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-slate-600 uppercase tracking-wider">Tipo</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-slate-600 uppercase tracking-wider">Cartão</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-slate-600 uppercase tracking-wider">Usuário</th>
                  <th className="px-4 py-3 text-right text-xs font-semibold text-slate-600 uppercase tracking-wider">Valor</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-slate-600 uppercase tracking-wider">Descrição</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((t, index) => {
                  const isNew = newTransactionIds.has(t.id)
                  const amount = parseFloat(t.amount)
                  const isCredit = t.type === 'credit'

                  return (
                    <tr 
                      key={t.id} 
                      className={`
                        transition-all duration-500 hover:bg-slate-50
                        ${isNew ? 'bg-emerald-50' : ''}
                      `}
                      style={{
                        animation: isNew ? 'slideInFromTop 0.5s ease-out' : undefined,
                        animationDelay: `${index * 50}ms`
                      }}
                    >
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          {isNew && (
                            <span className="relative flex h-3 w-3">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                              <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500" />
                            </span>
                          )}
                          <span className={`text-sm font-medium ${isNew ? 'text-emerald-700' : 'text-slate-700'}`}>
                            {timeAgo(t.created_at)}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`
                          inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold transition-transform
                          ${isCredit 
                            ? 'bg-emerald-100 text-emerald-700' 
                            : 'bg-rose-100 text-rose-700'
                          }
                          ${isNew ? 'scale-110' : ''}
                        `}>
                          {isCredit ? '↑ Crédito' : '↓ Débito'}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-1 rounded bg-slate-100 text-slate-700 font-mono text-sm">
                          #{t.card_number || '---'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-sm text-slate-800 font-medium truncate max-w-[150px]" title={t.user_name || undefined}>
                          {t.user_name || <span className="text-slate-400 italic">Sem nome</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right">
                        <span className={`
                          text-sm font-bold tabular-nums
                          ${isCredit ? 'text-emerald-600' : 'text-rose-600'}
                        `}>
                          {isCredit ? '+' : ''}{formatCurrency(amount)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-sm text-slate-600 truncate max-w-[200px]" title={t.description}>
                          {t.description}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Footer com status */}
        {!loading && !error && transactions.length > 0 && (
          <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-sm text-slate-500">
            <div className="flex items-center gap-2">
              <Heartbeat isActive={true} />
              <span>Sistema ativo</span>
            </div>
            <div>
              Exibindo {transactions.length} transações
            </div>
          </div>
        )}
      </div>

      {/* CSS para animações customizadas */}
      <style>{`
        @keyframes slideInFromTop {
          0% {
            opacity: 0;
            transform: translateY(-10px);
          }
          100% {
            opacity: 1;
            transform: translateY(0);
          }
        }
      `}</style>
    </div>
  )
}

export default MonitoringPage
