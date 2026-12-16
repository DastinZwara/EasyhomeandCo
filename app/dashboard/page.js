'use client'
import { useState, useEffect, useCallback } from 'react'
import { createClient } from '../../utils/supabase/client'
import { useRouter } from 'next/navigation'

function generateInviteCode(length = 8) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const array = new Uint8Array(length)
  crypto.getRandomValues(array)
  return Array.from(array, (byte) => chars[byte % chars.length]).join('')
}

export default function Dashboard() {
  const supabase = createClient()
  const router = useRouter()

  const [user, setUser] = useState(null)
  const [household, setHousehold] = useState(null)
  const [groceries, setGroceries] = useState([])
  const [newItemText, setNewItemText] = useState('')
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState('groceries') // 'groceries' | 'todos' | 'expiry'

  // Onboarding state (when profile.household_id is null)
  const [newHouseholdName, setNewHouseholdName] = useState('')
  const [creatingHousehold, setCreatingHousehold] = useState(false)
  const [joinCode, setJoinCode] = useState('')
  const [joiningHousehold, setJoiningHousehold] = useState(false)
  const [onboardingError, setOnboardingError] = useState('')

  // Invite state (when user is in a household)
  const [showInviteBox, setShowInviteBox] = useState(false)
  const [inviteCode, setInviteCode] = useState('')
  const [creatingInvite, setCreatingInvite] = useState(false)
  const [inviteError, setInviteError] = useState('')
  const [copied, setCopied] = useState(false)

  // 1. Load user, profile, household, and grocery items
  const loadData = useCallback(async () => {
    setLoading(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        router.push('/login')
        return
      }
      setUser(user)

      const { data: profile, error: profileErr } = await supabase
        .from('profiles')
        .select('household_id, households(id, name)')
        .eq('id', user.id)
        .single()

      if (profileErr) throw profileErr

      if (profile?.household_id) {
        setHousehold({
          id: profile.household_id,
          name: profile.households?.name,
        })

        const { data: items, error: groceryErr } = await supabase
          .from('grocery_items')
          .select('*')
          .eq('household_id', profile.household_id)
          .order('created_at', { ascending: false })

        if (groceryErr) throw groceryErr
        setGroceries(items || [])
      } else {
        // User has no household yet -> trigger onboarding view
        setHousehold(null)
        setGroceries([])
      }
    } catch (err) {
      console.error('Error loading dashboard:', err.message)
    } finally {
      setLoading(false)
    }
  }, [router, supabase])

  useEffect(() => {
    loadData()
  }, [loadData])

  // 2. Set up Realtime listener for groceries
  useEffect(() => {
    if (!household?.id) return

    const channel = supabase
      .channel(`realtime-groceries-${household.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'grocery_items',
          filter: `household_id=eq.${household.id}`,
        },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            setGroceries((prev) => [payload.new, ...prev])
          } else if (payload.eventType === 'UPDATE') {
            setGroceries((prev) =>
              prev.map((item) => (item.id === payload.new.id ? payload.new : item))
            )
          } else if (payload.eventType === 'DELETE') {
            setGroceries((prev) => prev.filter((item) => item.id !== payload.old.id))
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [household, supabase])

  // Onboarding Option A: Create a brand-new household
  const handleCreateHousehold = async (e) => {
    e.preventDefault()
    const trimmedName = newHouseholdName.trim()
    if (!trimmedName || !user?.id) return

    setCreatingHousehold(true)
    setOnboardingError('')

    try {
      const { data: createdHousehold, error: createErr } = await supabase
        .from('households')
        .insert([{ name: trimmedName }])
        .select('id, name')
        .single()

      if (createErr) throw createErr

      const { error: updateProfileErr } = await supabase
        .from('profiles')
        .update({ household_id: createdHousehold.id })
        .eq('id', user.id)

      if (updateProfileErr) throw updateProfileErr

      setNewHouseholdName('')
      await loadData()
    } catch (err) {
      setOnboardingError(err.message || 'Could not create household.')
    } finally {
      setCreatingHousehold(false)
    }
  }

  // Onboarding Option B: Join an existing household with an invite code
  const handleJoinHousehold = async (e) => {
    e.preventDefault()
    if (!joinCode.trim()) return

    setJoiningHousehold(true)
    setOnboardingError('')

    try {
      const { error: rpcError } = await supabase.rpc('redeem_household_invite', {
        invite_code: joinCode,
      })

      if (rpcError) throw rpcError

      setJoinCode('')
      await loadData()
    } catch (err) {
      setOnboardingError(err.message || 'Invalid or expired invite code.')
    } finally {
      setJoiningHousehold(false)
    }
  }

  // Generate and save a household invite code
  const handleCreateInvite = async () => {
    if (!household?.id || !user?.id) return

    setCreatingInvite(true)
    setInviteError('')
    setCopied(false)
    setShowInviteBox(true)

    try {
      const code = generateInviteCode(8)
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()

      const { error } = await supabase
        .from('household_invites')
        .insert([
          {
            household_id: household.id,
            code,
            created_by: user.id,
            expires_at: expiresAt,
          },
        ])

      if (error) throw error
      setInviteCode(code)
    } catch (err) {
      setInviteError(err.message || 'Could not create invite code.')
    } finally {
      setCreatingInvite(false)
    }
  }

  const handleCopyCode = async () => {
    if (!inviteCode) return
    try {
      await navigator.clipboard.writeText(inviteCode)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setInviteError('Failed to copy code to clipboard.')
    }
  }

  // 3. Add a new grocery item
  const handleAddGrocery = async (e) => {
    e.preventDefault()
    if (!newItemText.trim() || !household?.id) return

    try {
      const { error: insertError } = await supabase.from('grocery_items').insert([
        {
          title: newItemText,
          household_id: household.id,
          is_completed: false,
        },
      ])

      if (insertError) throw insertError
      setNewItemText('')
    } catch (err) {
      alert('Failed to add item: ' + err.message)
    }
  }

  // 4. Toggle grocery item completion
  const toggleItem = async (id, currentStatus) => {
    const newStatus = !currentStatus

    setGroceries((prevGroceries) =>
      prevGroceries.map((item) =>
        item.id === id ? { ...item, is_completed: newStatus } : item
      )
    )

    try {
      const { error } = await supabase
        .from('grocery_items')
        .update({ is_completed: newStatus })
        .eq('id', id)

      if (error) throw error
    } catch (err) {
      console.error('Error updating item in database:', err.message)
      setGroceries((prevGroceries) =>
        prevGroceries.map((item) =>
          item.id === id ? { ...item, is_completed: currentStatus } : item
        )
      )
    }
  }

  // 5. Delete a grocery item
  const deleteItem = async (id) => {
    setGroceries((prev) => prev.filter((item) => item.id !== id))
    const { error } = await supabase.from('grocery_items').delete().eq('id', id)

    if (error) {
      console.error('Error deleting item:', error.message)
    }
  }

  // 6. Log out function
  const handleLogout = async () => {
    await supabase.auth.signOut()
    router.push('/')
  }

  const sortedGroceries = [...groceries].sort((a, b) => {
    const completedDiff = Number(Boolean(a.is_completed)) - Number(Boolean(b.is_completed))
    if (completedDiff !== 0) return completedDiff
    return new Date(b.created_at) - new Date(a.created_at)
  })

  if (loading) {
    return (
      <div style={{ textAlign: 'center', marginTop: '50px', fontFamily: 'sans-serif' }}>
        Loading your home hub...
      </div>
    )
  }

  // ONBOARDING VIEW: User has no household_id yet
  if (!household) {
    return (
      <div
        style={{
          maxWidth: '500px',
          margin: '0 auto',
          minHeight: '100vh',
          fontFamily: 'sans-serif',
          backgroundColor: '#fff',
          boxShadow: '0 0 20px rgba(0,0,0,0.05)',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderBottom: '1px solid #eee',
            padding: '20px',
          }}
        >
          <div>
            <h1 style={{ fontSize: '22px', margin: 0 }}>Welcome to Home Hub</h1>
            <p style={{ color: '#666', fontSize: '13px', margin: '4px 0 0 0' }}>{user?.email}</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            style={{
              padding: '6px 10px',
              background: '#ff4d4d',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '13px',
            }}
          >
            Log Out
          </button>
        </div>

        <div style={{ padding: '24px 20px', display: 'flex', flexDirection: 'column', gap: '24px' }}>
          <p style={{ color: '#444', fontSize: '14px', margin: 0, lineHeight: 1.5 }}>
            You are not part of a household yet. Create a new one or enter an invite code from a household member.
          </p>

          {onboardingError && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '6px',
                backgroundColor: '#fdecea',
                color: '#b71c1c',
                fontSize: '13px',
              }}
            >
              {onboardingError}
            </div>
          )}

          {/* Join an existing household */}
          <form
            onSubmit={handleJoinHousehold}
            style={{
              padding: '16px',
              border: '1px solid #e5e7eb',
              borderRadius: '8px',
              backgroundColor: '#fafafa',
            }}
          >
            <h2 style={{ fontSize: '16px', margin: '0 0 8px 0' }}>Join with an Invite Code</h2>
            <p style={{ fontSize: '13px', color: '#666', margin: '0 0 12px 0' }}>
              Enter the 8-character code shared with you.
            </p>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                type="text"
                placeholder="e.g. A7K9P2QX"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                maxLength={12}
                required
                style={{
                  flex: 1,
                  padding: '10px',
                  borderRadius: '6px',
                  border: '1px solid #ccc',
                  fontSize: '14px',
                  letterSpacing: '1px',
                  textTransform: 'uppercase',
                }}
              />
              <button
                type="submit"
                disabled={joiningHousehold || !joinCode.trim()}
                style={{
                  padding: '10px 16px',
                  background: '#0070f3',
                  color: 'white',
                  border: 'none',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 'bold',
                  fontSize: '14px',
                }}
              >
                {joiningHousehold ? 'Joining...' : 'Join'}
              </button>
            </div>
          </form>

          <div style={{ textAlign: 'center', color: '#888', fontSize: '12px', fontWeight: 'bold' }}>
            OR
          </div>

          {/* Create a new household */}
          <form
            onSubmit={handleCreateHousehold}
            style={{
              padding: '16px',
              border: '1px solid #e5e7eb',
              borderRadius: '8px',
              backgroundColor: '#fafafa',
            }}
          >
            <h2 style={{ fontSize: '16px', margin: '0 0 8px 0' }}>Create a New Household</h2>
            <p style={{ fontSize: '13px', color: '#666', margin: '0 0 12px 0' }}>
              Start a shared space and invite others afterward.
            </p>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                type="text"
                placeholder="e.g. Smith Family, Apt 4B"
                value={newHouseholdName}
                onChange={(e) => setNewHouseholdName(e.target.value)}
                required
                style={{
                  flex: 1,
                  padding: '10px',
                  borderRadius: '6px',
                  border: '1px solid #ccc',
                  fontSize: '14px',
                }}
              />
              <button
                type="submit"
                disabled={creatingHousehold || !newHouseholdName.trim()}
                style={{
                  padding: '10px 16px',
                  background: '#111827',
                  color: 'white',
                  border: 'none',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 'bold',
                  fontSize: '14px',
                }}
              >
                {creatingHousehold ? 'Creating...' : 'Create'}
              </button>
            </div>
          </form>
        </div>
      </div>
    )
  }

  // MAIN DASHBOARD VIEW: User belongs to a household
  return (
    <div
      style={{
        maxWidth: '500px',
        margin: '0 auto',
        minHeight: '100vh',
        fontFamily: 'sans-serif',
        backgroundColor: '#fff',
        position: 'relative',
        boxShadow: '0 0 20px rgba(0,0,0,0.05)',
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
      }}
    >
      {/* Top Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          borderBottom: '1px solid #eee',
          padding: '20px',
          gap: '10px',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <h1 style={{ fontSize: '22px', margin: 0 }}>{household.name || 'My Home Hub'}</h1>
          <p
            style={{
              color: '#666',
              fontSize: '13px',
              margin: '4px 0 0 0',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {user?.email}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
          <button
            type="button"
            onClick={handleCreateInvite}
            disabled={creatingInvite}
            style={{
              padding: '6px 10px',
              background: '#0070f3',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '13px',
              fontWeight: 'bold',
            }}
          >
            {creatingInvite ? 'Creating...' : 'Invite to household'}
          </button>
          <button
            type="button"
            onClick={handleLogout}
            style={{
              padding: '6px 10px',
              background: '#ff4d4d',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '13px',
            }}
          >
            Log Out
          </button>
        </div>
      </div>

      {/* Invite Code Panel */}
      {showInviteBox && (
        <div
          style={{
            margin: '16px 20px 0 20px',
            padding: '14px',
            borderRadius: '8px',
            backgroundColor: '#f4f8ff',
            border: '1px solid #cce0ff',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: '6px',
            }}
          >
            <strong style={{ fontSize: '14px', color: '#004999' }}>Household Invite Code</strong>
            <button
              type="button"
              onClick={() => setShowInviteBox(false)}
              style={{
                background: 'none',
                border: 'none',
                color: '#666',
                cursor: 'pointer',
                fontSize: '14px',
              }}
            >
              ✕
            </button>
          </div>

          {inviteError ? (
            <p style={{ color: '#d93025', fontSize: '13px', margin: 0 }}>{inviteError}</p>
          ) : creatingInvite ? (
            <p style={{ color: '#555', fontSize: '13px', margin: 0 }}>Generating code...</p>
          ) : (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
              }}
            >
              <code
                style={{
                  fontSize: '18px',
                  fontWeight: 'bold',
                  letterSpacing: '2px',
                  color: '#111',
                }}
              >
                {inviteCode}
              </code>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  style={{
                    padding: '6px 10px',
                    background: '#0070f3',
                    color: 'white',
                    border: 'none',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    fontSize: '12px',
                  }}
                >
                  {copied ? 'Copied!' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={handleCreateInvite}
                  style={{
                    padding: '6px 10px',
                    background: '#e6eef8',
                    color: '#004999',
                    border: 'none',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    fontSize: '12px',
                  }}
                >
                  New Code
                </button>
              </div>
            </div>
          )}
          <p style={{ color: '#555', fontSize: '12px', margin: '8px 0 0 0' }}>
            Share this code with someone to join {household.name || 'your household'}. Expires in 7 days.
          </p>
        </div>
      )}

      {/* Main Content Area */}
      <div style={{ padding: '20px', paddingBottom: '90px', flex: 1, overflowY: 'auto' }}>
        {activeTab === 'groceries' && (
          <div>
            <h2 style={{ fontSize: '18px', marginBottom: '15px' }}>🛒 Shared Grocery List</h2>

            <form
              onSubmit={handleAddGrocery}
              style={{ display: 'flex', gap: '10px', marginBottom: '20px' }}
            >
              <input
                type="text"
                placeholder="Add item (e.g., Milk, Eggs)..."
                value={newItemText}
                onChange={(e) => setNewItemText(e.target.value)}
                style={{
                  flex: 1,
                  padding: '10px',
                  borderRadius: '6px',
                  border: '1px solid #ccc',
                  fontSize: '14px',
                }}
              />
              <button
                type="submit"
                style={{
                  padding: '10px 18px',
                  background: '#0070f3',
                  color: 'white',
                  border: 'none',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 'bold',
                }}
              >
                Add
              </button>
            </form>

            <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {sortedGroceries.length === 0 ? (
                <p style={{ color: '#888', fontStyle: 'italic', fontSize: '14px' }}>
                  No items on the list yet. Add one above!
                </p>
              ) : (
                sortedGroceries.map((item) => (
                  <li
                    key={item.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '12px 10px',
                      borderBottom: '1px solid #f0f0f0',
                      backgroundColor: item.is_completed ? '#fafafa' : 'white',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <input
                        type="checkbox"
                        checked={item.is_completed}
                        onChange={() => toggleItem(item.id, item.is_completed)}
                        style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                      />
                      <span
                        style={{
                          textDecoration: item.is_completed ? 'line-through' : 'none',
                          color: item.is_completed ? '#888' : '#000',
                          fontSize: '15px',
                        }}
                      >
                        {item.title}
                      </span>
                    </div>
                    <button
                      onClick={() => deleteItem(item.id)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#ff4d4d',
                        cursor: 'pointer',
                        fontSize: '16px',
                        padding: '4px',
                      }}
                    >
                      ✕
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        )}

        {activeTab === 'todos' && (
          <div>
            <h2 style={{ fontSize: '18px', marginBottom: '15px' }}>✅ Household To-Do's</h2>
            <p style={{ color: '#666', fontSize: '14px' }}>
              Household chores and task lists will appear here.
            </p>
          </div>
        )}

        {activeTab === 'expiry' && (
          <div>
            <h2 style={{ fontSize: '18px', marginBottom: '15px' }}>📅 Expiry & Important Dates</h2>
            <p style={{ color: '#666', fontSize: '14px' }}>
              Track food expiration dates and upcoming events here.
            </p>
          </div>
        )}
      </div>

      {/* Bottom Navigation Bar */}
      <nav
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          height: '65px',
          backgroundColor: '#ffffff',
          display: 'flex',
          justifyContent: 'space-around',
          alignItems: 'center',
          borderTop: '1px solid #eee',
          boxShadow: '0 -2px 10px rgba(0,0,0,0.03)',
        }}
      >
        <button
          type="button"
          onClick={() => setActiveTab('groceries')}
          style={navButtonStyle(activeTab === 'groceries')}
        >
          <span style={{ fontSize: '18px' }}>🛒</span>
          <span style={{ fontSize: '11px', marginTop: '3px' }}>Groceries</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('todos')}
          style={navButtonStyle(activeTab === 'todos')}
        >
          <span style={{ fontSize: '18px' }}>✅</span>
          <span style={{ fontSize: '11px', marginTop: '3px' }}>To-Do's</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('expiry')}
          style={navButtonStyle(activeTab === 'expiry')}
        >
          <span style={{ fontSize: '18px' }}>📅</span>
          <span style={{ fontSize: '11px', marginTop: '3px' }}>Expiry & Dates</span>
        </button>
      </nav>
    </div>
  )
}

function navButtonStyle(isActive) {
  return {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    flex: 1,
    height: '100%',
    color: isActive ? '#0070f3' : '#888888',
    fontWeight: isActive ? 'bold' : 'normal',
    transition: 'color 0.2s ease',
  }
}