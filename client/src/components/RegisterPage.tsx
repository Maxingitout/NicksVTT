import React, { useState } from 'react';

interface Props {
  /**
   * Called after the user successfully registers so the parent can navigate
   * to another page (typically the login page).
   */
  onRegistered: () => void;
  /** Navigate back to the login page (e.g. when clicking "Already have an account"). */
  onLoginNavigate: () => void;
}

/**
 * A simple registration form allowing users to create a new account.  Users
 * choose a username, password and role (DM or player).  Upon successful
 * registration the parent component is informed via `onRegistered` so it
 * can decide what to do next (such as navigating back to the login page).
 */
const RegisterPage: React.FC<Props> = ({ onRegistered, onLoginNavigate }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [role, setRole] = useState<'player' | 'dm'>('player');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password !== confirm) {
      setError('Passwords do not match');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ username, password, role })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error((data && data.message) || 'Registration failed');
      }
      // Registration succeeded
      onRegistered();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'radial-gradient(circle at 50% 15%,#5a2924,#1a100e 66%)',
        color: '#2c2119'
      }}
    >
      <form className="folio"
        onSubmit={handleSubmit}
        style={{
          padding: '2rem',
          borderRadius: '0.5rem',
          width: '360px',
          boxShadow: '0 12px 35px rgba(0,0,0,0.55)',borderTop:'7px solid #681d22'
        }}
      >
        <h1 style={{ fontSize: '1.5rem', marginBottom: '1rem', textAlign: 'center' }}>
          Create Account
        </h1>
        {error && (
          <p style={{ color: '#e57373', marginBottom: '0.75rem', fontSize: '0.85rem' }}>{error}</p>
        )}
        <div style={{ marginBottom: '0.75rem' }}>
          <label style={{ display: 'block', marginBottom: '0.25rem' }}>Username</label>
          <input
            type="text"
            value={username}
            onChange={e => setUsername(e.target.value)}
            required
            style={{
              width: '100%',
              padding: '0.5rem',
              borderRadius: '0.25rem',
              border: '1px solid #444',
              background: '#3a3a3a',
              color: '#fff'
            }}
          />
        </div>
        <div style={{ marginBottom: '0.75rem' }}>
          <label style={{ display: 'block', marginBottom: '0.25rem' }}>Password</label>
          <input
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            required
            style={{
              width: '100%',
              padding: '0.5rem',
              borderRadius: '0.25rem',
              border: '1px solid #444',
              background: '#3a3a3a',
              color: '#fff'
            }}
          />
        </div>
        <div style={{ marginBottom: '0.75rem' }}>
          <label style={{ display: 'block', marginBottom: '0.25rem' }}>Confirm Password</label>
          <input
            type="password"
            value={confirm}
            onChange={e => setConfirm(e.target.value)}
            required
            style={{
              width: '100%',
              padding: '0.5rem',
              borderRadius: '0.25rem',
              border: '1px solid #444',
              background: '#3a3a3a',
              color: '#fff'
            }}
          />
        </div>
        <div style={{ marginBottom: '1rem' }}>
          <label style={{ display: 'block', marginBottom: '0.25rem' }}>Role</label>
          <select
            value={role}
            onChange={e => setRole(e.target.value as 'player' | 'dm')}
            style={{
              width: '100%',
              padding: '0.5rem',
              borderRadius: '0.25rem',
              border: '1px solid #444',
              background: '#3a3a3a',
              color: '#fff'
            }}
          >
            <option value="player">Player</option>
            <option value="dm">DM</option>
          </select>
        </div>
        <button
          type="submit"
          disabled={loading}
          style={{
            width: '100%',
            padding: '0.5rem',
            background: loading ? '#666' : '#3f51b5',
            color: '#fff',
            border: 'none',
            borderRadius: '0.25rem',
            cursor: loading ? 'not-allowed' : 'pointer'
          }}
        >
          {loading ? 'Registering…' : 'Register'}
        </button>
        <p style={{ marginTop: '1rem', fontSize: '0.85rem', textAlign: 'center' }}>
          Already have an account?{' '}
          <a
            onClick={e => {
              e.preventDefault();
              onLoginNavigate();
            }}
            style={{ color: '#90caf9', cursor: 'pointer' }}
          >
            Log in
          </a>
        </p>
      </form>
    </div>
  );
};

export default RegisterPage;
