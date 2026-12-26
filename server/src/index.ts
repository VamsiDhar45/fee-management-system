import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { createClient, type User } from '@supabase/supabase-js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Gurukul Fee Management API is running' });
});

const supabaseUrl = process.env.SUPABASE_URL || '';
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabase = createClient(supabaseUrl, supabaseServiceKey);

interface AuthenticatedRequest extends Request {
  callerUser?: User;
}

const USER_REFERENCE_TABLES: Array<{ table: string; columns: string[] }> = [
  { table: 'incomes', columns: ['collected_by', 'created_by', 'updated_by', 'deleted_by'] },
  { table: 'expenses', columns: ['submitted_by', 'approved_by', 'created_by', 'updated_by'] },
  { table: 'hostels', columns: ['created_by', 'updated_by'] },
  { table: 'hostel_vendors', columns: ['created_by', 'updated_by'] },
  { table: 'hostel_items', columns: ['created_by', 'updated_by'] },
  { table: 'hostel_purchases', columns: ['created_by', 'updated_by'] },
  { table: 'payroll_employees', columns: ['created_by', 'updated_by'] },
  { table: 'payroll_advances', columns: ['created_by', 'updated_by'] },
  { table: 'payroll_monthly_records', columns: ['created_by', 'updated_by'] },
  { table: 'payroll_attendance', columns: ['created_by', 'updated_by'] },
];

function isUserBanned(user?: Pick<User, 'banned_until'> | null): boolean {
  if (!user?.banned_until) return false;
  const bannedUntilMs = new Date(user.banned_until).getTime();
  return Number.isFinite(bannedUntilMs) && bannedUntilMs > Date.now();
}

function getParamId(req: Request): string {
  const raw = req.params.id;
  return Array.isArray(raw) ? raw[0] : raw || '';
}

function isMissingSchemaObjectError(error: { code?: string; message?: string }): boolean {
  const code = error.code || '';
  const msg = (error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the')
  );
}

/** Verify the caller is an active manager or admin before managing staff accounts. */
async function requireManager(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }

    if (isUserBanned(user)) {
      return res.status(403).json({ error: 'Your account has been locked' });
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('id, role')
      .eq('id', user.id)
      .single();

    if (profileError || !profile || (profile.role !== 'manager' && profile.role !== 'admin')) {
      return res.status(403).json({ error: 'Only managers or admins can manage staff accounts' });
    }

    req.callerUser = user;
    next();
  } catch (err: any) {
    console.error('Authorization error:', err?.message || err);
    res.status(500).json({ error: 'Failed to verify authorization' });
  }
}

async function listAllAuthUsers(): Promise<Map<string, User>> {
  const usersById = new Map<string, User>();
  const perPage = 1000;
  let page = 1;

  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw error;

    const batch = data?.users || [];
    for (const u of batch) {
      usersById.set(u.id, u);
    }

    if (batch.length < perPage) break;
    page += 1;
  }

  return usersById;
}

/** Ensure the target user exists, is an accountant, and is not the caller themselves. */
async function resolveManageableAccountant(targetId: string, callerId: string, res: Response) {
  if (!targetId) {
    res.status(400).json({ error: 'User ID is required' });
    return null;
  }
  if (targetId === callerId) {
    res.status(400).json({ error: 'You cannot perform this action on your own account' });
    return null;
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('id, name, role, created_at')
    .eq('id', targetId)
    .maybeSingle();

  if (profileError) throw profileError;

  const { data: authData, error: authError } = await supabase.auth.admin.getUserById(targetId);
  if (authError || !authData?.user) {
    res.status(404).json({ error: 'Account not found' });
    return null;
  }

  const effectiveRole = profile?.role || authData.user.user_metadata?.role;
  if (effectiveRole !== 'accountant') {
    res.status(403).json({ error: 'Only accountant accounts can be managed here' });
    return null;
  }

  return { profile, authUser: authData.user };
}

/** Nullify historical foreign-key references so deleting an accountant preserves financial rows. */
async function clearUserReferences(userId: string) {
  await Promise.all(
    USER_REFERENCE_TABLES.map(async ({ table, columns }) => {
      for (const column of columns) {
        const { error } = await supabase
          .from(table)
          .update({ [column]: null })
          .eq(column, userId);

        if (error) {
          if (isMissingSchemaObjectError(error)) break;
          throw new Error(`Failed clearing ${table}.${column}: ${error.message}`);
        }
      }
    })
  );
}

app.get('/api/users', requireManager, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const [{ data: profiles, error: profilesError }, authUsersMap] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, name, role, created_at')
        .eq('role', 'accountant')
        .order('created_at', { ascending: false }),
      listAllAuthUsers(),
    ]);

    if (profilesError) throw profilesError;

    const users = (profiles || []).map((profile) => {
      const authUser = authUsersMap.get(profile.id);
      const bannedUntil = authUser?.banned_until ?? null;
      return {
        id: profile.id,
        name: profile.name,
        email: authUser?.email ?? '',
        role: profile.role,
        created_at: profile.created_at || authUser?.created_at || null,
        last_sign_in_at: authUser?.last_sign_in_at ?? null,
        banned_until: bannedUntil,
        is_locked: isUserBanned(authUser),
      };
    });

    res.json({ users });
  } catch (error: any) {
    console.error('Error listing users:', error.message);
    res.status(500).json({ error: error.message || 'Failed to load accountant accounts' });
  }
});

app.post('/api/users', requireManager, async (req: AuthenticatedRequest, res: Response) => {
  const { email, password, name, role } = req.body;
  if (!email || !password || !name || !role) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  if (role !== 'accountant' && role !== 'manager') {
    return res.status(400).json({ error: 'Invalid role' });
  }
  if (typeof password !== 'string' || password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters' });
  }

  try {
    // 1. Create user in auth schema
    const { data: authData, error: authError } = await supabase.auth.admin.createUser({
      email: String(email).trim(),
      password,
      email_confirm: true,
      user_metadata: { name: String(name).trim(), role }
    });

    if (authError) throw authError;

    // 2. Insert into profiles table
    if (authData.user) {
      const { error: profileError } = await supabase.from('profiles').insert([
        { id: authData.user.id, name: String(name).trim(), role }
      ]);
      if (profileError) {
        await supabase.auth.admin.deleteUser(authData.user.id);
        throw profileError;
      }
    }

    res.status(201).json({ message: 'User created successfully', user: authData.user });
  } catch (error: any) {
    console.error('Error creating user:', error.message);
    res.status(500).json({ error: error.message });
  }
});

app.patch('/api/users/:id/password', requireManager, async (req: AuthenticatedRequest, res: Response) => {
  const targetId = getParamId(req);
  const { password } = req.body;

  if (typeof password !== 'string' || password.length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters' });
  }

  try {
    const target = await resolveManageableAccountant(targetId, req.callerUser!.id, res);
    if (!target) return;

    const { error } = await supabase.auth.admin.updateUserById(targetId, { password });
    if (error) throw error;

    res.json({ message: 'Password updated successfully' });
  } catch (error: any) {
    console.error('Error resetting password:', error.message);
    res.status(500).json({ error: error.message || 'Failed to reset password' });
  }
});

app.patch('/api/users/:id/lock', requireManager, async (req: AuthenticatedRequest, res: Response) => {
  const targetId = getParamId(req);
  const { locked } = req.body;

  if (typeof locked !== 'boolean') {
    return res.status(400).json({ error: 'locked boolean flag is required' });
  }

  try {
    const target = await resolveManageableAccountant(targetId, req.callerUser!.id, res);
    if (!target) return;

    const { data, error } = await supabase.auth.admin.updateUserById(targetId, {
      ban_duration: locked ? '876000h' : 'none',
    });
    if (error) throw error;

    res.json({
      message: locked ? 'Account locked successfully' : 'Account unlocked successfully',
      is_locked: locked,
      banned_until: data.user?.banned_until ?? null,
    });
  } catch (error: any) {
    console.error('Error updating lock status:', error.message);
    res.status(500).json({ error: error.message || 'Failed to update account lock status' });
  }
});

app.delete('/api/users/:id', requireManager, async (req: AuthenticatedRequest, res: Response) => {
  const targetId = getParamId(req);

  try {
    const target = await resolveManageableAccountant(targetId, req.callerUser!.id, res);
    if (!target) return;

    await clearUserReferences(targetId);

    const { error: profileError } = await supabase
      .from('profiles')
      .delete()
      .eq('id', targetId);
    if (profileError) throw profileError;

    const { error: authDeleteError } = await supabase.auth.admin.deleteUser(targetId);
    if (authDeleteError) throw authDeleteError;

    res.json({ message: 'Account deleted successfully' });
  } catch (error: any) {
    console.error('Error deleting user:', error.message);
    res.status(500).json({ error: error.message || 'Failed to delete account' });
  }
});
app.post('/api/notify-expense', async (req, res) => {
  console.log('Received notify-expense request:', req.body);
  const { amount, category, date } = req.body;
  
  if (!amount || !category || !date) {
    console.warn('Missing required fields:', req.body);
    return res.status(400).json({ error: 'Missing required fields' });
  }

  const { SMS_API_USER, SMS_API_PASS, SMS_API_SENDER, MANAGER_PHONES } = process.env;
  console.log(`Using SMS Config - User: ${SMS_API_USER}, Sender: ${SMS_API_SENDER}, Phones: ${MANAGER_PHONES}`);

  if (!SMS_API_USER || !SMS_API_PASS || !MANAGER_PHONES) {
    console.error('SMS API credentials or MANAGER_PHONES not configured in environment.');
    return res.status(500).json({ error: 'Server configuration error for SMS' });
  }

  try {
    const phones = MANAGER_PHONES.split(',').map((p: string) => p.trim()).filter((p: string) => p.length > 0);
    const params = `${amount},${category},${date}`;
    console.log(`Sending SMS to ${phones.length} phones with params: ${params}`);
    
    // We fire a request for each phone number sequentially
    const results: any[] = [];
    const failed: any[] = [];

    for (const phone of phones) {
      const url = new URL('http://bhashsms.com/api/sendmsgutil.php');
      url.searchParams.append('user', SMS_API_USER);
      url.searchParams.append('pass', SMS_API_PASS);
      if (SMS_API_SENDER) url.searchParams.append('sender', SMS_API_SENDER);
      url.searchParams.append('phone', phone);
      url.searchParams.append('text', 'expencenotification');
      url.searchParams.append('priority', 'wa');
      url.searchParams.append('stype', 'normal');
      url.searchParams.append('Params', params);

      const requestUrl = url.toString();
      console.log(`Firing URL: ${requestUrl}`);

      try {
        const response = await fetch(requestUrl);
        const text = await response.text();
        console.log(`Response for ${phone}: ${response.status} ${text}`);
        if (!response.ok) {
          throw new Error(`SMS API error for ${phone}: ${response.statusText}`);
        }
        results.push({ phone, status: 'fulfilled', response: text });
      } catch (err: any) {
        console.error(`Failed to send SMS to ${phone}:`, err.message);
        failed.push({ phone, status: 'rejected', error: err.message });
        results.push({ phone, status: 'rejected', error: err.message });
      }
    }

    if (failed.length > 0) {
      console.warn('Some SMS notifications failed:', failed);
    }

    res.json({ success: true, results: results.map(r => r.status) });
  } catch (error: any) {
    console.error('Error sending expense notification:', error);
    res.status(500).json({ error: 'Failed to send notification' });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
