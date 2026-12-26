import React, { useMemo, useState } from 'react';
import {
  UserPlus,
  Shield,
  Users,
  KeyRound,
  Lock,
  Unlock,
  Trash2,
  RefreshCw,
  Search,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type StaffAccount } from '../api';
import toast from 'react-hot-toast';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Modal } from '../components/Modal';

export default function Settings() {
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    role: 'accountant',
  });

  // Modal state for accountant management actions
  const [passwordTarget, setPasswordTarget] = useState<StaffAccount | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [lockTarget, setLockTarget] = useState<StaffAccount | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StaffAccount | null>(null);

  const {
    data: accountants = [],
    isLoading: loadingAccountants,
    isFetching: refreshingAccountants,
    isError: loadError,
    error: loadErrorDetail,
    refetch,
  } = useQuery({
    queryKey: ['accountantUsers'],
    queryFn: api.getAccountantUsers,
  });

  const filteredAccountants = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return accountants;
    return accountants.filter(
      (acc) =>
        acc.name.toLowerCase().includes(q) ||
        acc.email.toLowerCase().includes(q)
    );
  }, [accountants, searchTerm]);

  const activeCount = accountants.filter((a) => !a.is_locked).length;
  const lockedCount = accountants.filter((a) => a.is_locked).length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name || !formData.email || !formData.password) {
      toast.error('All fields are required.');
      return;
    }

    setLoading(true);
    try {
      await api.createStaffUser(formData);
      toast.success(`${formData.role === 'manager' ? 'Manager' : 'Accountant'} created successfully!`);
      setFormData({ name: '', email: '', password: '', role: 'accountant' });
      queryClient.invalidateQueries({ queryKey: ['accountantUsers'] });
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || `Failed to create ${formData.role}`);
    } finally {
      setLoading(false);
    }
  };

  const resetPasswordMutation = useMutation({
    mutationFn: ({ userId, password }: { userId: string; password: string }) =>
      api.resetStaffPassword(userId, password),
    onSuccess: () => {
      toast.success(`Password updated for ${passwordTarget?.name || 'accountant'}.`);
      setPasswordTarget(null);
      setNewPassword('');
      setConfirmPassword('');
      setShowNewPassword(false);
    },
    onError: (err: any) => {
      toast.error(err?.message || 'Failed to reset password');
    },
  });

  const lockMutation = useMutation({
    mutationFn: ({ userId, locked }: { userId: string; locked: boolean }) =>
      api.setStaffLockStatus(userId, locked),
    onSuccess: (res) => {
      toast.success(res.message || 'Account status updated');
      setLockTarget(null);
      queryClient.invalidateQueries({ queryKey: ['accountantUsers'] });
    },
    onError: (err: any) => {
      toast.error(err?.message || 'Failed to update account lock status');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (userId: string) => api.deleteStaffUser(userId),
    onSuccess: () => {
      toast.success(`Deleted ${deleteTarget?.name || 'accountant'} account.`);
      setDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ['accountantUsers'] });
    },
    onError: (err: any) => {
      toast.error(err?.message || 'Failed to delete account');
    },
  });

  const handleResetPasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTarget) return;
    if (newPassword.length < 6) {
      toast.error('Password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match.');
      return;
    }
    resetPasswordMutation.mutate({ userId: passwordTarget.id, password: newPassword });
  };

  const formatDate = (iso: string | null) => {
    if (!iso) return 'Never';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
  };

  return (
    <div className="max-w-6xl space-y-6">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">Settings & Users</h1>
        <p className="text-muted-foreground mt-1">Manage system settings and staff accounts</p>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="text-primary h-5 w-5" />
              Create Staff Account
            </CardTitle>
            <CardDescription>Add a new Manager or Accountant account to the system.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label>Full Name</Label>
                <Input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="E.g. Jane Doe"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label>Email Address</Label>
                <Input
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  placeholder="jane@gurukul.com"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label>Password</Label>
                <Input
                  type="password"
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  placeholder="Minimum 6 characters"
                  minLength={6}
                  required
                />
              </div>

              <div className="space-y-2">
                <Label>Role</Label>
                <select
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  value={formData.role}
                  onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                  required
                >
                  <option value="accountant">Accountant</option>
                  <option value="manager">Manager</option>
                </select>
              </div>

              <Button type="submit" className="w-full gap-2 mt-2" disabled={loading}>
                <UserPlus size={18} />
                {loading ? 'Creating...' : 'Create Account'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-8">
          <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Users className="text-primary h-5 w-5" />
                Accountant Accounts
              </CardTitle>
              <CardDescription className="mt-1">
                {accountants.length} total · {activeCount} active · {lockedCount} locked
              </CardDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="gap-2 self-start sm:self-auto"
              onClick={() => refetch()}
              disabled={refreshingAccountants}
            >
              <RefreshCw size={14} className={refreshingAccountants ? 'animate-spin' : ''} />
              Refresh
            </Button>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} />
              <Input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search accountant by name or email..."
                className="pl-9"
              />
            </div>

            {loadingAccountants ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                Loading accountant accounts...
              </div>
            ) : loadError ? (
              <div className="py-8 text-center space-y-2">
                <p className="text-sm text-destructive">
                  {(loadErrorDetail as Error)?.message || 'Failed to load accountant accounts.'}
                </p>
                <Button variant="outline" size="sm" onClick={() => refetch()}>
                  Retry
                </Button>
              </div>
            ) : filteredAccountants.length === 0 ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                {accountants.length === 0
                  ? 'No accountant accounts created yet.'
                  : 'No accountant accounts match your search.'}
              </div>
            ) : (
              <div className="overflow-x-auto border border-border rounded-lg">
                <table className="w-full text-sm text-left">
                  <thead className="text-xs text-muted-foreground uppercase bg-muted/50 border-b border-border">
                    <tr>
                      <th className="px-4 py-3 font-medium">Accountant</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Last Sign In</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredAccountants.map((acc) => (
                      <tr key={acc.id} className="hover:bg-muted/30 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-medium text-foreground">{acc.name}</div>
                          <div className="text-xs text-muted-foreground">{acc.email || 'No email'}</div>
                        </td>
                        <td className="px-4 py-3">
                          {acc.is_locked ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-destructive/15 text-destructive">
                              <Lock size={12} /> Locked
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                              Active
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          <div>{formatDate(acc.last_sign_in_at)}</div>
                          <div className="text-[11px] opacity-75">Created {formatDate(acc.created_at)}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              className="gap-1.5 h-8 px-2.5"
                              onClick={() => {
                                setPasswordTarget(acc);
                                setNewPassword('');
                                setConfirmPassword('');
                                setShowNewPassword(false);
                              }}
                              title="Reset Password"
                            >
                              <KeyRound size={14} />
                              <span className="hidden sm:inline">Password</span>
                            </Button>

                            <Button
                              variant="outline"
                              size="sm"
                              className={`gap-1.5 h-8 px-2.5 ${
                                acc.is_locked
                                  ? 'text-emerald-600 border-emerald-200 hover:bg-emerald-50 dark:text-emerald-400 dark:border-emerald-900 dark:hover:bg-emerald-950/30'
                                  : 'text-amber-600 border-amber-200 hover:bg-amber-50 dark:text-amber-400 dark:border-amber-900 dark:hover:bg-amber-950/30'
                              }`}
                              onClick={() => setLockTarget(acc)}
                              title={acc.is_locked ? 'Unlock Account' : 'Lock Account'}
                            >
                              {acc.is_locked ? <Unlock size={14} /> : <Lock size={14} />}
                              <span className="hidden sm:inline">{acc.is_locked ? 'Unlock' : 'Lock'}</span>
                            </Button>

                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10"
                              onClick={() => setDeleteTarget(acc)}
                              title="Delete Account"
                            >
                              <Trash2 size={15} />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Reset Password Modal */}
      <Modal
        isOpen={Boolean(passwordTarget)}
        onClose={() => setPasswordTarget(null)}
        title={`Reset Password${passwordTarget ? ` — ${passwordTarget.name}` : ''}`}
      >
        <form onSubmit={handleResetPasswordSubmit} className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Set a new password for <span className="font-medium text-foreground">{passwordTarget?.email}</span>.
          </p>

          <div className="space-y-2">
            <Label htmlFor="new-password">New Password</Label>
            <div className="relative">
              <Input
                id="new-password"
                type={showNewPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                minLength={6}
                required
              />
              <button
                type="button"
                onClick={() => setShowNewPassword(!showNewPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirm-password">Confirm Password</Label>
            <Input
              id="confirm-password"
              type={showNewPassword ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              minLength={6}
              required
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setPasswordTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={resetPasswordMutation.isPending}>
              {resetPasswordMutation.isPending ? 'Saving...' : 'Update Password'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Lock / Unlock Confirmation Modal */}
      <Modal
        isOpen={Boolean(lockTarget)}
        onClose={() => setLockTarget(null)}
        title={lockTarget?.is_locked ? 'Unlock Accountant Account' : 'Lock Accountant Account'}
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {lockTarget?.is_locked ? (
              <>
                Unlock <span className="font-medium text-foreground">{lockTarget.name}</span> ({lockTarget.email}) so they can sign in again?
              </>
            ) : (
              <>
                Lock <span className="font-medium text-foreground">{lockTarget?.name}</span> ({lockTarget?.email})? They will be blocked from signing in and signed out of active sessions.
              </>
            )}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setLockTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant={lockTarget?.is_locked ? 'default' : 'destructive'}
              disabled={lockMutation.isPending || !lockTarget}
              onClick={() =>
                lockTarget &&
                lockMutation.mutate({ userId: lockTarget.id, locked: !lockTarget.is_locked })
              }
            >
              {lockMutation.isPending
                ? 'Updating...'
                : lockTarget?.is_locked
                  ? 'Unlock Account'
                  : 'Lock Account'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Accountant Account"
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Permanently delete <span className="font-medium text-foreground">{deleteTarget?.name}</span> ({deleteTarget?.email})? This cannot be undone. Existing fee receipts and expense records created by this user will be preserved.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteMutation.isPending || !deleteTarget}
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete Account'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
