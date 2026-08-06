import React from 'react';

interface State { error: Error | null }

export default class AppErrorBoundary extends React.Component<React.PropsWithChildren, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State { return { error }; }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('VTT render failed', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <div style={{ minHeight: '100vh', boxSizing: 'border-box', padding: 32, background: '#1a1a1a', color: '#fff' }}>
      <h1>The VTT could not display this page</h1>
      <p style={{ color: '#ffb4b4' }}>{this.state.error.message}</p>
      <button onClick={() => window.location.reload()}>Reload VTT</button>
    </div>;
  }
}
