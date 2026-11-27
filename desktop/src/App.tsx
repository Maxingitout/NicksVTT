import React, { useEffect, useState } from 'react';
import LoginPage from './components/LoginPage';
import RegisterPage from './components/RegisterPage';
import Dashboard from './components/Dashboard';
import MapView from './components/MapView';
import WorldMapView from './components/WorldMapView';
import RulesReference from './components/RulesReference';
import RollLog from './components/RollLog';
import DMEncounter from './components/DMEncounter';
// no socket.io

// Simple type definitions
export interface User {
  id: number;
  username: string;
  role: string;
  token: string;
}

const API_BASE = '/api';

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(() => {
    // try to read from localStorage
    const stored = localStorage.getItem('user');
    if (stored) {
      return JSON.parse(stored);
    }
    return null;
  });
  // Current page determines which view is shown.  Added 'world' for the
  // world map view.
  const [page, setPage] = useState<'login' | 'register' | 'dashboard' | 'map' | 'world' | 'rules' | 'logs' | 'dm-encounter'>('login');
  const [campaignId, setCampaignId] = useState<number | null>(null);
  const [mapId, setMapId] = useState<number | null>(null);
  // Track the type of the current map so we know whether to show the
  // world map component or the battle map component.  It will be set
  // when navigating from the dashboard.
  const [mapType, setMapType] = useState<string | null>(null);
  // No socket in this implementation

  useEffect(() => {
    if (user) {
      setPage('dashboard');
    } else {
      setPage('login');
    }
  }, [user]);

  // Removed socket logic

  const handleLogin = (u: User) => {
    setUser(u);
    localStorage.setItem('user', JSON.stringify(u));
  };
  const handleLogout = () => {
    setUser(null);
    localStorage.removeItem('user');
    setPage('login');
  };

  if (page === 'login') {
    return (
      <LoginPage
        onLogin={handleLogin}
        onRegisterNavigate={() => setPage('register')}
      />
    );
  }
  if (page === 'register') {
    return (
      <RegisterPage
        onRegistered={() => {
          // After registration go back to login page
          setPage('login');
        }}
        onLoginNavigate={() => setPage('login')}
      />
    );
  }
  if (page === 'dashboard' && user) {
    return (
      <Dashboard
        user={user}
        onLogout={handleLogout}
        onOpenRules={() => setPage('rules')}
        onOpenLogs={() => setPage('logs')}
        onOpenDMEncounter={() => setPage('dm-encounter')}
        // When opening a map from the dashboard, we receive the map type
        // as the third argument.  Use it to decide whether to show the
        // battle map view or the world map view.  Update state accordingly.
        onOpenMap={(cId, mId, type) => {
          setCampaignId(cId);
          setMapId(mId);
          setMapType(type);
          setPage('map');
        }}
      />
    );
  }
  if (page === 'rules' && user) {
    return <RulesReference onBack={() => setPage('dashboard')} />;
  }
  if (page === 'logs' && user) return <RollLog user={user} onBack={() => setPage(mapId ? 'map' : 'dashboard')} />;
  if (page === 'dm-encounter' && user && (user.role === 'dm' || user.role === 'co_dm')) return <DMEncounter user={user} onBack={() => setPage('dashboard')} />;
  if (page === 'map' && user && mapId !== null && campaignId !== null) {
    return (
      <MapView
        user={user}
        campaignId={campaignId}
        mapId={mapId}
        // When the user chooses to go back from a map, return to the
        // dashboard and reset map state.
        onBack={() => {
          setPage('dashboard');
          setMapId(null);
          setMapType(null);
        }}
        // Provide a callback to open the world map from within a battle map.
        onOpenWorld={(worldMapId) => {
          setMapId(worldMapId);
          setMapType('world');
          setPage('world');
        }}
        onOpenLogs={() => setPage('logs')}
        onPublishedMap={(nextMapId, nextType) => { setMapId(nextMapId); setMapType(nextType); setPage('map'); }}
      />
    );
  }
  if (page === 'world' && user && mapId !== null && campaignId !== null) {
    return (
      <WorldMapView
        user={user}
        campaignId={campaignId}
        mapId={mapId}
        onOpenBattleMap={(battleId) => {
          // Navigate to a battle map from the world map
          setMapId(battleId);
          setMapType('battle');
          setPage('map');
        }}
        onBack={() => {
          // Return to dashboard
          setPage('dashboard');
          setMapId(null);
          setMapType(null);
        }}
        onOpenLogs={() => setPage('logs')}
      />
    );
  }
  return <div>Loading...</div>;
};

export default App;
