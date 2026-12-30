import { useState, useRef, useEffect, useMemo } from 'react';
import { Outlet, NavLink } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import { L1_LOCALES, L2_LOCALES, getUILabel, getTagline } from '../../lib/locales';
import { resetAllProgress } from '../../lib/resetProgress';
import RelatoLogo from './RelatoLogo';

export default function Layout() {
  const { user, profile, signOut, refreshProfile, isTeacher, isAdmin, isStudent, l1, l2, textSize } = useAuth();

  const [unreadMessages, setUnreadMessages] = useState(0);

  useEffect(() => {
    if (!isAdmin) return;
    function fetchUnread() {
      supabase
        .from('contact_messages')
        .select('id', { count: 'exact', head: true })
        .is('read_at', null)
        .then(({ count }) => setUnreadMessages(count || 0));
    }
    fetchUnread();
    window.addEventListener('messages-read', fetchUnread);
    return () => window.removeEventListener('messages-read', fetchUnread);
  }, [isAdmin]);

  const navItems = useMemo(() => {
    const items = [
      { to: '/', label: getUILabel('navLibrary', l1) },
      { to: '/flashcards', label: getUILabel('navFlashcards', l1) },
    ];
    if (l1 === 'es' || l1 === 'en') {
      items.push({ to: '/exercises', label: getUILabel('navExercises', l1) });
    }
    return items;
  }, [l1]);

  const [showSettings, setShowSettings] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinName, setJoinName] = useState('');
  const [joinStatus, setJoinStatus] = useState(null);
  const settingsRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(e) {
      if (settingsRef.current && !settingsRef.current.contains(e.target)) {
        setShowSettings(false);
      }
    }
    if (showSettings) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showSettings]);

  async function handleJoinClass() {
    if (!joinCode.trim()) return;
    const name = joinName.trim();
    if (!name) { setJoinStatus('Please enter your name'); return; }
    setJoinStatus('loading');
    if (name !== (profile?.display_name || '')) {
      const { error: nameErr } = await supabase
        .from('profiles')
        .update({ display_name: name })
        .eq('id', user.id);
      if (nameErr) { setJoinStatus('Could not save name'); return; }
    }
    const { data, error } = await supabase.rpc('join_class_by_code', { code: joinCode.trim().toUpperCase() });
    if (error) {
      setJoinStatus(error.message);
    } else {
      await refreshProfile();
      setJoinStatus(`Joined ${data.class_name}!`);
      setJoinCode('');
      setJoinName('');
      setTimeout(() => { setShowJoin(false); setJoinStatus(null); }, 1500);
    }
  }

  return (
    <div className="h-dvh flex flex-col bg-white overflow-hidden">
      <header className="border-b border-gray-200 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2">
            <RelatoLogo size={26} />
            <h1 className="text-xl font-semibold tracking-tight text-gray-900">Relato</h1>
          </div>
          <span className="text-xs text-gray-400 hidden sm:inline">
            {getTagline(l2)}
          </span>
        </div>
        <div className="flex items-center gap-4">
          {isTeacher && (
            <NavLink
              to="/teacher"
              className="text-sm text-gray-500 hover:text-gray-900"
            >
              Teacher
            </NavLink>
          )}
          {isAdmin && (
            <NavLink
              to="/admin"
              className="relative text-sm text-gray-500 hover:text-gray-900"
            >
              Admin
              {unreadMessages > 0 && (
                <span className="absolute -top-1 -right-2.5 w-2 h-2 bg-red-500 rounded-full" />
              )}
            </NavLink>
          )}
          <div className="relative" ref={settingsRef}>
            <button
              onClick={() => setShowSettings(!showSettings)}
              className="hidden sm:flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900"
            >
              <span>{profile?.display_name || user?.email}</span>
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            <button
              onClick={() => setShowSettings(!showSettings)}
              className="sm:hidden flex items-center justify-center w-9 h-9 rounded-full bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-gray-900 transition-colors"
              aria-label="Settings"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.241-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.248a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
              </svg>
            </button>
            {showSettings && (
              <div className="absolute right-0 top-full mt-1 w-[calc(100vw-32px)] sm:w-64 bg-white border border-gray-200 rounded-lg shadow-lg z-50">
                <div className="px-4 py-3 border-b border-gray-100">
                  <p className="text-sm font-medium text-gray-900">{profile?.display_name || 'User'}</p>
                  <p className="text-xs text-gray-400">{user?.email}</p>
                  <p className="text-xs text-gray-400 capitalize">{profile?.role || 'student'}</p>
                </div>
                <div className="px-4 py-3 border-b border-gray-100">
                  <p className="text-xs font-medium text-gray-500 mb-1.5">{getUILabel('iAmLearning', l1)}</p>
                  <div className="grid grid-cols-2 gap-1">
                    {/* Settings exposes the full L2 list (incl. beta zh) so existing
                        users can switch and test; signup stays beta-filtered. */}
                    {Object.values(L2_LOCALES).map((loc) => (
                      <button
                        key={loc.code}
                        onClick={async () => {
                          const updates = { l2: loc.code };
                          if (loc.code !== 'en') updates.l1 = 'en';
                          await supabase.from('profiles').update(updates).eq('id', user.id);
                          await refreshProfile();
                        }}
                        className={`py-1 rounded text-xs font-medium border transition-colors ${
                          l2 === loc.code
                            ? 'bg-gray-900 text-white border-gray-900'
                            : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400'
                        }`}
                      >
                        {loc.label}
                      </button>
                    ))}
                  </div>
                </div>
                {l2 === 'en' && (
                <div className="px-4 py-3 border-b border-gray-100">
                  <p className="text-xs font-medium text-gray-500 mb-1.5">{getUILabel('myLanguage', l1)}</p>
                  <div className="grid grid-cols-2 gap-1">
                    {Object.values(L1_LOCALES).map((loc) => (
                      <button
                        key={loc.code}
                        onClick={async () => {
                          await supabase.from('profiles').update({ l1: loc.code }).eq('id', user.id);
                          await refreshProfile();
                        }}
                        className={`py-1 rounded text-xs font-medium border transition-colors ${
                          l1 === loc.code
                            ? 'bg-gray-900 text-white border-gray-900'
                            : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400'
                        }`}
                      >
                        {loc.label}
                      </button>
                    ))}
                  </div>
                </div>
                )}
                <div className="px-4 py-3 border-b border-gray-100">
                  <p className="text-xs font-medium text-gray-500 mb-1.5">{getUILabel('textSize', l1)}</p>
                  <div className="grid grid-cols-4 gap-1">
                    {[
                      { key: 'small', labelKey: 'textSizeSmall' },
                      { key: 'medium', labelKey: 'textSizeMedium' },
                      { key: 'large', labelKey: 'textSizeLarge' },
                      { key: 'xlarge', labelKey: 'textSizeXLarge' },
                    ].map(({ key, labelKey }) => (
                      <button
                        key={key}
                        onClick={async () => {
                          localStorage.setItem('relato_text_size', key);
                          supabase.from('profiles').update({ text_size: key }).eq('id', user.id).catch(() => {});
                          await refreshProfile();
                        }}
                        className={`py-1 rounded text-xs font-medium border transition-colors ${
                          textSize === key
                            ? 'bg-gray-900 text-white border-gray-900'
                            : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400'
                        }`}
                      >
                        {getUILabel(labelKey, l1)}
                      </button>
                    ))}
                  </div>
                </div>
                {!isAdmin && (
                  <div className="px-4 py-3 border-b border-gray-100">
                    {!showJoin ? (
                      <button
                        onClick={() => { setShowJoin(true); setJoinName(profile?.display_name || ''); }}
                        className="text-sm text-gray-700 hover:text-gray-900"
                      >
                        {getUILabel('joinClass', l1)}
                      </button>
                    ) : (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={joinName}
                          onChange={e => setJoinName(e.target.value)}
                          placeholder={getUILabel('yourNameForTeacher', l1)}
                          className="w-full px-2 py-1 border border-gray-300 rounded text-sm focus:outline-none focus:ring-1 focus:ring-gray-900"
                          autoFocus
                        />
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={joinCode}
                            onChange={e => setJoinCode(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && handleJoinClass()}
                            placeholder={getUILabel('classCode', l1)}
                            className="flex-1 px-2 py-1 border border-gray-300 rounded text-sm focus:outline-none focus:ring-1 focus:ring-gray-900"
                          />
                          <button onClick={handleJoinClass} disabled={joinStatus === 'loading'} className="px-2 py-1 text-sm bg-gray-900 text-white rounded hover:bg-gray-800 disabled:opacity-50">Join</button>
                        </div>
                        {joinStatus && joinStatus !== 'loading' && (
                          <p className={`text-xs ${joinStatus.startsWith('Joined') ? 'text-green-600' : 'text-red-500'}`}>
                            {joinStatus}
                          </p>
                        )}
                        <button onClick={() => { setShowJoin(false); setJoinStatus(null); setJoinName(''); }} className="text-xs text-gray-400 hover:text-gray-600">Cancel</button>
                      </div>
                    )}
                  </div>
                )}
                <div className="px-4 py-3 border-b border-gray-100">
                  <button
                    onClick={async () => {
                      if (!confirm(getUILabel('resetAllConfirm', l1))) return;
                      await resetAllProgress(user.id);
                      setShowSettings(false);
                      window.location.reload();
                    }}
                    className="text-sm text-red-500 hover:text-red-700"
                  >
                    {getUILabel('resetAllProgress', l1)}
                  </button>
                </div>
                <div className="px-4 py-3">
                  <button
                    onClick={() => { setShowSettings(false); signOut(); }}
                    className="text-sm text-gray-500 hover:text-gray-900"
                  >
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <nav className="border-b border-gray-100 px-4 overflow-x-auto scrollbar-none">
        <div className="flex gap-0.5 sm:gap-1">
          {navItems.map(({ to, label }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `px-3 sm:px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                  isActive
                    ? 'border-gray-900 text-gray-900'
                    : 'border-transparent text-gray-500 hover:text-gray-700 active:text-gray-900'
                }`
              }
            >
              {label}
            </NavLink>
          ))}
        </div>
      </nav>

      <main className="flex-1 min-h-0">
        <Outlet />
      </main>

      <footer className="border-t border-gray-100 px-4 py-2 flex items-center justify-center gap-4">
        <a href="/landing" className="text-xs text-gray-400 hover:text-gray-600">
          About Relato
        </a>
        <a href="/approach" className="text-xs text-gray-400 hover:text-gray-600">
          Our Approach
        </a>
      </footer>
    </div>
  );
}
