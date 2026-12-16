'use client'

import { useMemo, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/utils/supabase/client'

type HouseholdChoice = 'new' | 'existing'

export default function AuthPage() {
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])

  const [isLogin, setIsLogin] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  // Explicit decision on Sign Up: does the user already have a household, or create a new one?
  const [householdChoice, setHouseholdChoice] = useState<HouseholdChoice>('new')
  const [householdName, setHouseholdName] = useState('')
  const [inviteCode, setInviteCode] = useState('')

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setMessage(null)

    try {
      if (isLogin) {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email,
          password,
        })
        if (authError) throw authError

        router.push('/dashboard')
        router.refresh()
        return
      }

      if (householdChoice === 'new' && !householdName.trim()) {
        throw new Error('Please enter a name for your new household.')
      }
      if (householdChoice === 'existing' && !inviteCode.trim()) {
        throw new Error('Please enter your existing household invite code.')
      }

      const { data, error: authError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            household_action: householdChoice === 'new' ? 'create' : 'join',
            household_name:
              householdChoice === 'new' ? householdName.trim() : null,
            invite_code:
              householdChoice === 'existing'
                ? inviteCode.trim().toUpperCase()
                : null,
          },
        },
      })

      if (authError) throw authError

      if (data.session) {
        router.push('/dashboard')
        router.refresh()
      } else {
        setMessage('Check your email to confirm your account before signing in.')
        setLoading(false)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed'
      setError(msg)
      setLoading(false)
    }
  }

  const toggleAuthMode = () => {
    setIsLogin((prev) => !prev)
    setError(null)
    setMessage(null)
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100vh',
        gap: '20px',
        fontFamily: 'sans-serif',
        padding: '16px',
      }}
    >
      <h1 style={{ fontSize: '40px', textAlign: 'center', margin: 0 }}>
        EasyHomeandCo
      </h1>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          padding: '30px',
          border: '1px solid #ddd',
          borderRadius: '8px',
          boxShadow: '0 4px 6px rgba(0,0,0,0.1)',
          width: '100%',
          maxWidth: '380px',
        }}
      >
        <h2 style={{ marginBottom: '20px', fontSize: '24px' }}>
          {isLogin ? 'Log In' : 'Sign Up'}
        </h2>

        {error && (
          <p
            style={{
              color: '#c62828',
              fontSize: '13px',
              marginBottom: '15px',
              textAlign: 'center',
            }}
          >
            {error}
          </p>
        )}

        {message && (
          <p
            style={{
              color: '#0a5',
              fontSize: '13px',
              marginBottom: '15px',
              textAlign: 'center',
            }}
          >
            {message}
          </p>
        )}

        <form
          onSubmit={handleSubmit}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
            width: '100%',
          }}
        >
          <input
            type="email"
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
            style={{ padding: '10px', borderRadius: '4px', border: '1px solid #ccc' }}
          />
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={isLogin ? 'current-password' : 'new-password'}
            minLength={6}
            required
            style={{ padding: '10px', borderRadius: '4px', border: '1px solid #ccc' }}
          />

          {!isLogin && (
            <fieldset
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                padding: '12px',
                borderRadius: '6px',
                backgroundColor: '#f8f9fa',
                border: '1px solid #e5e7eb',
                margin: 0,
              }}
            >
              <legend
                style={{
                  fontSize: '13px',
                  fontWeight: 600,
                  color: '#222',
                  padding: '0 4px',
                }}
              >
                Do you already have a household, or would you like to create a new one?
              </legend>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="radio"
                  name="householdChoice"
                  checked={householdChoice === 'new'}
                  onChange={() => setHouseholdChoice('new')}
                />
                Create a new household
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="radio"
                  name="householdChoice"
                  checked={householdChoice === 'existing'}
                  onChange={() => setHouseholdChoice('existing')}
                />
                I already have a household
              </label>

              {householdChoice === 'new' ? (
                <input
                  type="text"
                  placeholder="New household name (e.g. Our Home)"
                  value={householdName}
                  onChange={(e) => setHouseholdName(e.target.value)}
                  required
                  style={{
                    padding: '10px',
                    borderRadius: '4px',
                    border: '1px solid #ccc',
                    backgroundColor: '#fff',
                  }}
                />
              ) : (
                <input
                  type="text"
                  placeholder="Enter existing household invite code"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  required
                  style={{
                    padding: '10px',
                    borderRadius: '4px',
                    border: '1px solid #ccc',
                    backgroundColor: '#fff',
                  }}
                />
              )}
            </fieldset>
          )}

          <button
            type="submit"
            disabled={loading}
            style={{
              padding: '10px',
              cursor: loading ? 'not-allowed' : 'pointer',
              borderRadius: '4px',
              border: 'none',
              backgroundColor: '#0070f3',
              color: 'white',
              fontWeight: 'bold',
              marginTop: '4px',
              opacity: loading ? 0.7 : 1,
            }}
          >
            {loading
              ? isLogin
                ? 'Logging in...'
                : 'Creating account...'
              : isLogin
                ? 'Log In'
                : 'Sign Up'}
          </button>
        </form>

        <button
          type="button"
          onClick={toggleAuthMode}
          disabled={loading}
          style={{
            marginTop: '16px',
            background: 'none',
            border: 'none',
            color: '#0070f3',
            cursor: 'pointer',
            fontSize: '13px',
            textDecoration: 'underline',
          }}
        >
          {isLogin
            ? "Don't have an account? Sign Up"
            : 'Already have an account? Log In'}
        </button>
      </div>
    </div>
  )
}