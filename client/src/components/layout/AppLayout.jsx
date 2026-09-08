import { Sidebar } from './Sidebar.jsx';

// The shared shell every authenticated page renders itself into: Sidebar +
// a content column. Each page is still responsible for its own <TopNav>
// and <main> inside `children` (there's no nested <Outlet/> routing here —
// every route in App.jsx renders a full page component directly, same as
// before this pass), so page-specific content/handlers/state are untouched
// — only the chrome wrapping them changed.
export function AppLayout({ children }) {
  return (
    <div className="flex h-screen bg-gray-50 overflow-hidden">
      <Sidebar />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">{children}</div>
    </div>
  );
}

export default AppLayout;
