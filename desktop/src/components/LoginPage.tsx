import React, { useState } from 'react';
import { User } from '../App';

interface Props {
  onLogin: (u: User) => void;
  /** Navigate to the registration page when the user clicks the register link */
  onRegisterNavigate: () => void;
}

const LoginPage: React.FC<Props> = ({ onLogin, onRegisterNavigate }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ username, password })
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.message || 'Login failed');
      }
      const data = await res.json();
      // Populate the user object with the id returned by the server.
      const user: User = {
        id: data.id,
        username: data.username,
        role: data.role,
        token: data.token
      };
      onLogin(user);
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'radial-gradient(circle at 50% 15%,#5a2924,#1a100e 66%)', color: '#2c2119' }}>
      <form className="folio" onSubmit={handleSubmit} style={{ padding: '2.2rem', borderRadius: '0.5rem', width: 'min(390px,90vw)', boxShadow: '0 12px 35px rgba(0,0,0,0.55)', borderTop:'7px solid #681d22' }}>
        <div style={{textAlign:'center',color:'#b69247',fontSize:30}}>◆</div><h1 style={{ fontSize: '1.8rem', margin:'.3rem 0', textAlign: 'center', color:'#681d22',fontVariant:'small-caps' }}>Nick's Virtual Tabletop</h1><p style={{textAlign:'center',fontStyle:'italic',marginTop:0}}>Gather your party. Your adventure awaits.</p>
        {error && <p style={{ color: '#e57373', marginBottom: '0.5rem', fontSize: '0.85rem' }}>{error}</p>}
        <div style={{ marginBottom: '0.75rem' }}>
          <label style={{ display: 'block', marginBottom: '0.25rem' }}>Username</label>
          <input
            type="text"
            value={username}
            onChange={e => setUsername(e.target.value)}
            style={{ width: '100%', padding: '0.5rem', borderRadius: '0.25rem', border: '1px solid #444', background: '#3a3a3a', color: '#fff' }}
            required
          />
        </div>
        <div style={{ marginBottom: '1rem' }}>
          <label style={{ display: 'block', marginBottom: '0.25rem' }}>Password</label>
          <input
            type="password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            style={{ width: '100%', padding: '0.5rem', borderRadius: '0.25rem', border: '1px solid #444', background: '#3a3a3a', color: '#fff' }}
            required
          />
        </div>
        <button type="submit" style={{ width: '100%', padding: '0.65rem' }}>
          Login
        </button>
        <p style={{ marginTop: '1rem', fontSize: '0.85rem', textAlign: 'center' }}>
          Don’t have an account?{' '}
          <a
            onClick={e => {
              e.preventDefault();
              onRegisterNavigate();
            }}
            style={{ color: '#681d22', fontWeight:700,cursor: 'pointer' }}
          >
            Register
          </a>
        </p>
      </form>
    </div>
  );
};

export default LoginPage;
