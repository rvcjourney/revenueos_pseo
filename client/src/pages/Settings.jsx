import { useState } from 'react';
import { AppLayout } from '../components/layout/AppLayout.jsx';
import { TopNav } from '../components/layout/TopNav.jsx';
import Button from '../components/ui/Button.jsx';
import Field from '../components/ui/Field.jsx';
import Card from '../components/ui/Card.jsx';
import Badge from '../components/ui/Badge.jsx';
import { useAuth } from '../hooks/useAuth.js';

const SECTIONS = ['General', 'Account', 'Team', 'Billing', 'API', 'Notifications', 'Security'];

// Mock-only screen — General/Account read from the real signed-in user
// (useAuth()) so at least those two tabs show true information; Team/
// Billing/API/Notifications/Security are placeholder-only, same status as
// Templates/Keywords/Analytics/Integrations. Every "Save"/"Update" action
// here is inert — no backend endpoint exists for any of it yet.
export default function Settings() {
  const { user } = useAuth();
  const [section, setSection] = useState('General');

  return (
    <AppLayout>
      <TopNav title="Settings" />
      <main className="flex-1 overflow-y-auto">
        <div className="flex h-full">
          <div className="w-48 border-r border-gray-200 bg-white p-3 flex flex-col gap-0.5 shrink-0">
            {SECTIONS.map((s) => (
              <button
                key={s}
                onClick={() => setSection(s)}
                className={`px-3 py-2 rounded-[6px] text-sm font-medium text-left transition-all ${
                  section === s ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-6">
            {section === 'General' && (
              <div className="max-w-lg flex flex-col gap-5">
                <div>
                  <h2 className="font-semibold text-gray-900 mb-0.5">General Settings</h2>
                  <p className="text-sm text-gray-500">Workspace-level configuration.</p>
                </div>
                <Card className="p-5 flex flex-col gap-4">
                  <Field label="Workspace name" defaultValue="My Workspace" />
                  <div>
                    <span className="block text-sm font-medium text-gray-700 mb-1.5">Default language</span>
                    <select className="w-full border border-gray-200 rounded-[6px] bg-white text-gray-900 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                      <option>English (US)</option>
                      <option>English (UK)</option>
                      <option>Spanish</option>
                    </select>
                  </div>
                  <Button disabled>Save Changes</Button>
                </Card>
              </div>
            )}

            {section === 'Account' && (
              <div className="max-w-lg flex flex-col gap-5">
                <div>
                  <h2 className="font-semibold text-gray-900 mb-0.5">Account</h2>
                  <p className="text-sm text-gray-500">Your personal account details.</p>
                </div>
                <Card className="p-5">
                  <div className="flex items-center gap-4 mb-5 pb-5 border-b border-gray-100">
                    <div className="w-14 h-14 bg-blue-600 rounded-full flex items-center justify-center text-white text-lg font-semibold">
                      {(user?.email || '?').slice(0, 1).toUpperCase()}
                    </div>
                    <div>
                      <p className="font-semibold text-gray-900">{user?.user_metadata?.full_name || user?.email}</p>
                      <p className="text-sm text-gray-500">{user?.email}</p>
                    </div>
                  </div>
                  <div className="flex flex-col gap-4">
                    <Field label="Email address" defaultValue={user?.email || ''} disabled />
                    <Button disabled>Save Changes</Button>
                  </div>
                </Card>
              </div>
            )}

            {section === 'Team' && (
              <div className="max-w-2xl flex flex-col gap-5">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-semibold text-gray-900 mb-0.5">Team Members</h2>
                    <p className="text-sm text-gray-500">Manage who has access to your workspace.</p>
                  </div>
                  <Button size="sm" disabled>Invite Member</Button>
                </div>
                <Card padding="none">
                  {[{ name: user?.user_metadata?.full_name || user?.email || 'You', role: 'Owner' }].map((m, i) => (
                    <div key={i} className="flex items-center gap-3 px-5 py-3 border-b border-gray-50 last:border-0">
                      <div className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center text-blue-700 text-xs font-semibold">
                        {m.name.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-gray-900">{m.name}</p>
                      </div>
                      <Badge tone="approved">{m.role}</Badge>
                    </div>
                  ))}
                </Card>
              </div>
            )}

            {section === 'Billing' && (
              <div className="max-w-lg flex flex-col gap-5">
                <div>
                  <h2 className="font-semibold text-gray-900 mb-0.5">Billing</h2>
                  <p className="text-sm text-gray-500">Manage your plan and payment details.</p>
                </div>
                <Card className="p-5 flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold text-gray-900 mb-1">No plan configured</h3>
                    <p className="text-sm text-gray-500">Billing isn't set up for this workspace yet.</p>
                  </div>
                  <Button variant="secondary" disabled>Manage plan</Button>
                </Card>
              </div>
            )}

            {section === 'API' && (
              <div className="max-w-lg flex flex-col gap-5">
                <div>
                  <h2 className="font-semibold text-gray-900 mb-0.5">API Keys</h2>
                  <p className="text-sm text-gray-500">Use API keys to integrate with your own systems.</p>
                </div>
                <Card className="p-5 flex flex-col gap-4">
                  <p className="text-sm text-gray-500">No API keys have been issued yet.</p>
                  <Button variant="secondary" disabled>+ Create New Key</Button>
                </Card>
              </div>
            )}

            {section === 'Notifications' && (
              <div className="max-w-lg flex flex-col gap-5">
                <div>
                  <h2 className="font-semibold text-gray-900 mb-0.5">Notifications</h2>
                  <p className="text-sm text-gray-500">Control how and when you receive alerts.</p>
                </div>
                <Card className="p-5">
                  {[
                    { label: 'Generation complete', desc: 'Notify when a batch of pages finishes generating' },
                    { label: 'Publish success', desc: 'Alert when pages are successfully published' },
                    { label: 'Generation failed', desc: 'Alert when page generation fails' },
                  ].map((n, i) => (
                    <div key={i} className="flex items-center justify-between py-3.5 border-b border-gray-50 last:border-0">
                      <div>
                        <p className="text-sm font-medium text-gray-900">{n.label}</p>
                        <p className="text-xs text-gray-500">{n.desc}</p>
                      </div>
                      <label className="relative inline-flex items-center cursor-not-allowed ml-4 opacity-50">
                        <input type="checkbox" disabled className="sr-only peer" />
                        <div className="w-9 h-5 bg-gray-200 rounded-full peer" />
                        <div className="absolute top-0.5 left-0.5 bg-white rounded-full h-4 w-4" />
                      </label>
                    </div>
                  ))}
                </Card>
              </div>
            )}

            {section === 'Security' && (
              <div className="max-w-lg flex flex-col gap-5">
                <div>
                  <h2 className="font-semibold text-gray-900 mb-0.5">Security</h2>
                  <p className="text-sm text-gray-500">Protect your account with strong authentication.</p>
                </div>
                <Card className="p-5">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-semibold text-gray-900 text-sm mb-0.5">Two-Factor Authentication</h3>
                      <p className="text-xs text-gray-500">Add an extra layer of security to your account.</p>
                    </div>
                    <Badge tone="neutral">Disabled</Badge>
                  </div>
                  <Button variant="secondary" size="sm" className="mt-4" disabled>
                    Enable 2FA
                  </Button>
                </Card>
              </div>
            )}
          </div>
        </div>
      </main>
    </AppLayout>
  );
}
