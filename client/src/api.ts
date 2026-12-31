import { supabase } from './supabase';

export interface Entity {
  id: string;
  name: string;
  description: string;
  created_at: string;
  has_gst?: boolean;
}

export interface Batch {
  id: string;
  name: string;
  created_at: string;
  is_active?: boolean;
  installment_count?: number;
  installment_due_dates?: string[];
}

export interface BatchInput {
  name: string;
  is_active?: boolean;
  installment_count?: number;
  installment_due_dates?: string[];
}

export interface StudentRemark {
  id: string;
  student_id: string;
  remark: string;
  remark_date: string;
  created_by: string | null;
  created_at: string;
  profiles?: {
    name: string;
    role: string;
  } | null;
}

export interface StaffAccount {
  id: string;
  name: string;
  email: string;
  role: 'accountant' | 'manager' | 'admin';
  created_at: string | null;
  last_sign_in_at: string | null;
  banned_until: string | null;
  is_locked: boolean;
}

const getApiBaseUrl = () => {
  const raw = (import.meta.env.VITE_API_URL || 'http://localhost:5000').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw}`;
};

async function serverApiRequest<T>(
  path: string,
  options: RequestInit = {},
  fallbackError: string = 'Request failed'
): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (session?.access_token) {
    headers.set('Authorization', `Bearer ${session.access_token}`);
  }

  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || fallbackError);
  }
  return response.json() as Promise<T>;
}

export const api = {
  getBatches: async () => {
    const { data, error } = await supabase.from('batches').select('*').order('created_at', { ascending: true });
    if (error) throw error;
    // Deduplicate by name in case seed ran multiple times
    const seen = new Map<string, Batch>();
    (data as Batch[])?.forEach(b => { if (!seen.has(b.name)) seen.set(b.name, b); });
    return Array.from(seen.values()) as Batch[];
  },

  getActiveBatches: async () => {
    const allBatches = await api.getBatches();
    return allBatches.filter(b => b.is_active !== false);
  },

  createEntity: async (name: string, description: string, has_gst: boolean = false) => {
    const { data, error } = await supabase.from('entities').insert([{ name, description, has_gst }]).select();
    if (error) throw error;
    return data[0] as Entity;
  },

  createBatch: async (input: string | BatchInput) => {
    const payload = typeof input === 'string'
      ? { name: input }
      : {
          name: input.name,
          is_active: input.is_active ?? true,
          installment_count: input.installment_count ?? 1,
          installment_due_dates: input.installment_due_dates ?? [],
        };
    const { data, error } = await supabase.from('batches').insert([payload]).select();
    if (error) throw error;
    return data[0] as Batch;
  },

  updateEntity: async (id: string, name: string, description: string, has_gst: boolean = false) => {
    const { data, error } = await supabase.from('entities').update({ name, description, has_gst }).eq('id', id).select();
    if (error) throw error;
    return data[0] as Entity;
  },

  updateBatch: async (id: string, input: string | Partial<BatchInput>) => {
    const payload = typeof input === 'string' ? { name: input } : input;
    const { data, error } = await supabase.from('batches').update(payload).eq('id', id).select();
    if (error) throw error;
    return data[0] as Batch;
  },

  getStudents: async (
    page: number = 1, 
    limit: number = 10, 
    searchTerm: string = '', 
    batchId: string = '',
    sortBy: string = 'created_at',
    sortOrder: 'asc' | 'desc' = 'desc'
  ) => {
    const start = (page - 1) * limit;
    const end = start + limit - 1;

    let query = supabase
      .from('students')
      .select(`
        *,
        batches (name),
        fee_structures (total_amount)
      `, { count: 'exact' });

    if (searchTerm) {
      query = query.ilike('name', `%${searchTerm}%`);
    }

    if (batchId) {
      query = query.eq('batch_id', batchId);
    }

    const { data, error, count } = await query
      .order(sortBy, { ascending: sortOrder === 'asc' })
      .range(start, end);

    if (error) throw error;
    return { 
      data: data || [], 
      count: count || 0, 
      totalPages: count ? Math.ceil(count / limit) : 0 
    };
  },

  checkAdmissionNumberExists: async (admissionNumber: string, excludeStudentId?: string) => {
    const trimmed = admissionNumber.trim();
    if (!trimmed) return false;
    let query = supabase
      .from('students')
      .select('id')
      .ilike('admission_number', trimmed)
      .limit(1);
    if (excludeStudentId) {
      query = query.neq('id', excludeStudentId);
    }
    const { data, error } = await query;
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  },

  onboardStudent: async (studentData: {
    batch_id: string;
    name: string;
    contact_number: string;
    enrollment_date: string;
    admission_number: string;
    is_residential?: boolean;
    is_ac?: boolean | null;
  }, totalFee: number, installments: { amount_due: number; due_date: string }[], feeComponents: { category_name: string; amount: number; entity_id: string }[], discount?: { amount: number; reason?: string }) => {
    const trimmedAdm = studentData.admission_number.trim();
    if (!trimmedAdm) {
      throw new Error('Admission number is required.');
    }

    const exists = await api.checkAdmissionNumberExists(trimmedAdm);
    if (exists) {
      throw new Error(`Admission number "${trimmedAdm}" is already in use.`);
    }

    // 1. Create Student
    const { data: student, error: studentError } = await supabase
      .from('students')
      .insert([{ ...studentData, admission_number: trimmedAdm }])
      .select()
      .single();
    if (studentError) {
      if (studentError.code === '23505') {
        throw new Error(`Admission number "${trimmedAdm}" is already in use.`);
      }
      throw studentError;
    }

    // 2. Create Fee Structure
    const feeStructurePayload: Record<string, any> = {
      student_id: student.id,
      total_amount: totalFee,
    };
    if (discount && (discount.amount > 0 || discount.reason?.trim())) {
      feeStructurePayload.discount_amount = discount.amount;
      feeStructurePayload.discount_reason = discount.reason?.trim() || null;
    }
    const { data: feeStructure, error: feeError } = await supabase
      .from('fee_structures')
      .insert([feeStructurePayload])
      .select()
      .single();
    if (feeError) throw feeError;

    // 3. Create Fee Components
    if (feeComponents.length > 0) {
      const componentsData = feeComponents.map(comp => ({
        fee_structure_id: feeStructure.id,
        category_name: comp.category_name,
        amount: comp.amount,
        entity_id: comp.entity_id
      }));
      const { error: compError } = await supabase
        .from('fee_components')
        .insert(componentsData);
      if (compError) throw compError;
    }

    // 4. Create Installments
    const installmentData = installments.map(inst => ({
      fee_structure_id: feeStructure.id,
      amount_due: inst.amount_due,
      due_date: inst.due_date,
      status: 'PENDING'
    }));

    const { error: instError } = await supabase
      .from('fee_installments')
      .insert(installmentData);
    if (instError) throw instError;

    return student;
  },

  updateStudent: async (
    studentId: string,
    studentData: {
      name: string;
      admission_number: string;
      contact_number: string;
      batch_id: string;
      enrollment_date: string;
      is_residential: boolean;
      is_ac: boolean | null;
    }
  ) => {
    const trimmedAdm = studentData.admission_number.trim();
    if (!trimmedAdm) {
      throw new Error('Admission number is required.');
    }

    const exists = await api.checkAdmissionNumberExists(trimmedAdm, studentId);
    if (exists) {
      throw new Error(`Admission number "${trimmedAdm}" is already in use.`);
    }

    const { data, error } = await supabase
      .from('students')
      .update({
        ...studentData,
        admission_number: trimmedAdm,
        is_ac: studentData.is_residential ? studentData.is_ac : null,
      })
      .eq('id', studentId)
      .select(`
        *,
        batches (name)
      `)
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new Error(`Admission number "${trimmedAdm}" is already in use.`);
      }
      throw error;
    }
    return data;
  },

  updateStudentComplete: async (
    studentId: string,
    studentData: {
      name: string;
      admission_number: string;
      contact_number: string;
      batch_id: string;
      enrollment_date: string;
      is_residential: boolean;
      is_ac: boolean | null;
    },
    feeStructureId: string | null,
    totalFee: number,
    installments: { dbId?: string; amount_due: number; due_date: string }[],
    feeComponents: { dbId?: string; category_name: string; amount: number; entity_id: string }[],
    discount?: { amount: number; reason?: string }
  ) => {
    // Fetch existing student fee details to protect components/installments that already have payments
    const existingStudent = await api.getStudentFeeDetails(studentId);
    const activeIncomes = existingStudent?.incomes || [];
    const existingStructure = existingStudent?.fee_structures?.[0];
    const resolvedStructureId = feeStructureId || existingStructure?.id || null;
    const existingComponents = existingStructure?.fee_components || [];
    const existingInstallments = existingStructure?.fee_installments || [];

    // Compute paid amounts per existing component & installment
    const paidByComponent = new Map<string, number>();
    const paidByInstallment = new Map<string, number>();
    for (const inc of activeIncomes) {
      if (inc.installment_id) {
        paidByInstallment.set(
          inc.installment_id,
          (paidByInstallment.get(inc.installment_id) || 0) + Number(inc.amount || 0)
        );
      }
      for (const alloc of inc.income_allocations || []) {
        if (alloc.fee_component_id) {
          paidByComponent.set(
            alloc.fee_component_id,
            (paidByComponent.get(alloc.fee_component_id) || 0) + Number(alloc.amount || 0)
          );
        }
      }
    }

    // Validate components before mutating
    const incomingCompIds = new Set(feeComponents.map((c) => c.dbId).filter(Boolean));
    for (const existingComp of existingComponents) {
      const paid = paidByComponent.get(existingComp.id) || 0;
      if (!incomingCompIds.has(existingComp.id) && paid > 0) {
        throw new Error(
          `Cannot delete fee component "${existingComp.category_name}" because ₹${paid.toLocaleString()} has already been paid toward it.`
        );
      }
    }
    for (const comp of feeComponents) {
      if (comp.dbId) {
        const paid = paidByComponent.get(comp.dbId) || 0;
        if (comp.amount < paid) {
          throw new Error(
            `Fee component "${comp.category_name}" cannot be less than ₹${paid.toLocaleString()} already paid.`
          );
        }
      }
    }

    // Validate installments before mutating
    const incomingInstIds = new Set(installments.map((i) => i.dbId).filter(Boolean));
    for (const existingInst of existingInstallments) {
      const paid = paidByInstallment.get(existingInst.id) || 0;
      if (!incomingInstIds.has(existingInst.id) && paid > 0) {
        throw new Error(
          `Cannot delete an installment that already has ₹${paid.toLocaleString()} paid.`
        );
      }
    }
    for (const inst of installments) {
      if (inst.dbId) {
        const paid = paidByInstallment.get(inst.dbId) || 0;
        if (inst.amount_due < paid) {
          throw new Error(
            `Installment due on ${inst.due_date} cannot be less than ₹${paid.toLocaleString()} already paid.`
          );
        }
      }
    }

    // Compute total active paid across all incomes
    const totalPaid = activeIncomes.reduce((sum: number, inc: any) => sum + Number(inc.amount || 0), 0);
    if (totalFee < totalPaid) {
      throw new Error(
        `Net fee (₹${totalFee.toLocaleString()}) cannot be less than ₹${totalPaid.toLocaleString()} already paid. Void mistaken transactions first if needed.`
      );
    }

    // 1. Update Student (admission_number is immutable once created)
    const { admission_number: _ignoredAdm, ...updatableStudentData } = studentData;
    const { data: student, error: studentError } = await supabase
      .from('students')
      .update({
        ...updatableStudentData,
        is_ac: studentData.is_residential ? studentData.is_ac : null,
      })
      .eq('id', studentId)
      .select()
      .single();

    if (studentError) throw studentError;

    // 2. Update or Create Fee Structure
    let activeStructureId = resolvedStructureId;
    const feeStructureUpdate: Record<string, any> = { total_amount: totalFee };
    if (
      discount &&
      (discount.amount > 0 ||
        discount.reason?.trim() ||
        Number(existingStructure?.discount_amount || 0) > 0 ||
        Boolean(existingStructure?.discount_reason))
    ) {
      feeStructureUpdate.discount_amount = discount.amount;
      feeStructureUpdate.discount_reason = discount.reason?.trim() || null;
    }

    if (activeStructureId) {
      const { error: fsErr } = await supabase
        .from('fee_structures')
        .update(feeStructureUpdate)
        .eq('id', activeStructureId);
      if (fsErr) throw fsErr;
    } else {
      const { data: createdFs, error: fsErr } = await supabase
        .from('fee_structures')
        .insert([{ student_id: studentId, ...feeStructureUpdate }])
        .select()
        .single();
      if (fsErr) throw fsErr;
      activeStructureId = createdFs.id;
    }

    // 3. Sync Fee Components
    const compIdsToDelete = existingComponents
      .filter((c: any) => !incomingCompIds.has(c.id))
      .map((c: any) => c.id);
    if (compIdsToDelete.length > 0) {
      const { error: delCompErr } = await supabase
        .from('fee_components')
        .delete()
        .in('id', compIdsToDelete);
      if (delCompErr) throw delCompErr;
    }

    for (const comp of feeComponents) {
      if (comp.dbId) {
        const { error: updCompErr } = await supabase
          .from('fee_components')
          .update({
            category_name: comp.category_name,
            amount: comp.amount,
            entity_id: comp.entity_id,
          })
          .eq('id', comp.dbId);
        if (updCompErr) throw updCompErr;
      } else {
        const { error: insCompErr } = await supabase
          .from('fee_components')
          .insert([{
            fee_structure_id: activeStructureId,
            category_name: comp.category_name,
            amount: comp.amount,
            entity_id: comp.entity_id,
          }]);
        if (insCompErr) throw insCompErr;
      }
    }

    // 4. Sync Fee Installments
    const instIdsToDelete = existingInstallments
      .filter((i: any) => !incomingInstIds.has(i.id))
      .map((i: any) => i.id);
    if (instIdsToDelete.length > 0) {
      const { error: delInstErr } = await supabase
        .from('fee_installments')
        .delete()
        .in('id', instIdsToDelete);
      if (delInstErr) throw delInstErr;
    }

    for (const inst of installments) {
      if (inst.dbId) {
        const paid = paidByInstallment.get(inst.dbId) || 0;
        const status = paid >= inst.amount_due ? 'PAID' : paid > 0 ? 'PARTIAL' : 'PENDING';
        const { error: updInstErr } = await supabase
          .from('fee_installments')
          .update({
            amount_due: inst.amount_due,
            due_date: inst.due_date,
            status,
          })
          .eq('id', inst.dbId);
        if (updInstErr) throw updInstErr;
      } else {
        const { error: insInstErr } = await supabase
          .from('fee_installments')
          .insert([{
            fee_structure_id: activeStructureId,
            amount_due: inst.amount_due,
            due_date: inst.due_date,
            status: 'PENDING',
          }]);
        if (insInstErr) throw insInstErr;
      }
    }

    return student;
  },

  deleteStudent: async (studentId: string) => {
    // First, delete associated incomes (which cascades to income_allocations)
    // to prevent foreign key constraint violations.
    const { error: incomeError } = await supabase
      .from('incomes')
      .delete()
      .eq('student_id', studentId);
    if (incomeError) throw incomeError;

    // Then delete the student (cascades to fee_structures, installments, components)
    const { error } = await supabase
      .from('students')
      .delete()
      .eq('id', studentId);
    if (error) throw error;
  },

  getStudentFeeDetails: async (studentId: string) => {
    const { data, error } = await supabase
      .from('students')
      .select(`
        *,
        batches (name),
        fee_structures (
          id, total_amount, discount_amount, discount_reason,
          fee_installments (*),
          fee_components (*, entities(name, description, has_gst))
        ),
        incomes (
          *,
          entities (name, description, has_gst),
          income_allocations (*)
        )
      `)
      .eq('id', studentId)
      .single();
    if (error) throw error;
    
    // Filter out deleted incomes
    if (data && data.incomes) {
      data.incomes = data.incomes.filter((inc: any) => inc.status === 'ACTIVE');
    }
    
    return data;
  },

  getStudentRemarks: async (studentId: string): Promise<StudentRemark[]> => {
    const { data, error } = await supabase
      .from('student_remarks')
      .select(`
        *,
        profiles:created_by (name, role)
      `)
      .eq('student_id', studentId)
      .order('remark_date', { ascending: false })
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []) as StudentRemark[];
  },

  addStudentRemark: async (
    studentId: string,
    remark: string,
    remarkDate: string,
    createdBy?: string
  ): Promise<StudentRemark> => {
    const trimmed = remark.trim();
    if (!trimmed) {
      throw new Error('Remark cannot be empty.');
    }
    const payload: Record<string, any> = {
      student_id: studentId,
      remark: trimmed,
      remark_date: remarkDate || new Date().toISOString().split('T')[0],
    };
    if (createdBy) {
      payload.created_by = createdBy;
    }
    const { data, error } = await supabase
      .from('student_remarks')
      .insert([payload])
      .select(`
        *,
        profiles:created_by (name, role)
      `)
      .single();
    if (error) throw error;
    return data as StudentRemark;
  },

  deleteStudentRemark: async (remarkId: string) => {
    const { error } = await supabase
      .from('student_remarks')
      .delete()
      .eq('id', remarkId);
    if (error) throw error;
  },

  generateReceiptNumber: async (_entityId: string, entityName: string, paymentMode: string = 'CASH') => {
    const initials = entityName.split(' ').filter(w => w.length > 0).map(w => w[0]).join('').substring(0, 3).toUpperCase();
    const modeCode = paymentMode.toUpperCase() === 'CASH' ? 'C' : 'B';
    const prefix = `${initials || 'GKL'}-${modeCode}`;
    const year = new Date().getFullYear();

    const { data, error } = await supabase
      .from('incomes')
      .select('receipt_number')
      .ilike('receipt_number', `${prefix}-${year}-%`)
      .order('receipt_number', { ascending: false })
      .limit(1);
    
    if (error) throw error;
    
    if (data && data.length > 0 && data[0].receipt_number) {
      const lastNumber = data[0].receipt_number;
      const parts = lastNumber.split('-');
      if (parts.length === 4) {
        const nextNum = parseInt(parts[3], 10) + 1;
        return `${prefix}-${year}-${nextNum.toString().padStart(4, '0')}`;
      }
    }
    return `${prefix}-${year}-0001`;
  },

  recordPayment: async (paymentData: {
    student_id: string;
    installment_id: string;
    payment_mode: string;
    reference_number?: string;
    allocations: { fee_component_id: string; amount: number; entity_id: string; entity_name: string }[];
  }) => {
    // Group allocations by entity_id
    const groupedAllocations = paymentData.allocations.reduce((acc, alloc) => {
      if (!acc[alloc.entity_id]) {
        acc[alloc.entity_id] = {
          entity_id: alloc.entity_id,
          entity_name: alloc.entity_name,
          allocations: [],
          totalAmount: 0
        };
      }
      acc[alloc.entity_id].allocations.push(alloc);
      acc[alloc.entity_id].totalAmount += alloc.amount;
      return acc;
    }, {} as Record<string, { entity_id: string, entity_name: string, allocations: any[], totalAmount: number }>);

    const incomes = [];

    for (const group of Object.values(groupedAllocations)) {
      const receipt_number = await api.generateReceiptNumber(group.entity_id, group.entity_name, paymentData.payment_mode);
      
      // 1. Insert Income
      const { data: income, error: incomeError } = await supabase.from('incomes').insert({
        entity_id: group.entity_id,
        student_id: paymentData.student_id,
        installment_id: paymentData.installment_id,
        amount: group.totalAmount,
        payment_mode: paymentData.payment_mode,
        reference_number: paymentData.reference_number || null,
        receipt_number: receipt_number
      }).select('*, entities(name, description, has_gst)').single();
      
      if (incomeError) throw incomeError;

      // 2. Insert Allocations
      if (group.allocations.length > 0) {
        const allocsToInsert = group.allocations.map(a => ({
          income_id: income.id,
          fee_component_id: a.fee_component_id,
          amount: a.amount
        }));
        const { error: allocError } = await supabase.from('income_allocations').insert(allocsToInsert);
        if (allocError) throw allocError;
      }
      
      incomes.push(income);
    }

    // 3. Update Installment Status
    const { data: allIncomes } = await supabase.from('incomes').select('amount').eq('installment_id', paymentData.installment_id).eq('status', 'ACTIVE');
    const totalPaid = allIncomes?.reduce((acc, curr) => acc + Number(curr.amount), 0) || 0;
    
    const { data: inst } = await supabase.from('fee_installments').select('amount_due').eq('id', paymentData.installment_id).single();
    
    if (inst) {
      let status = 'PENDING';
      if (totalPaid >= Number(inst.amount_due)) status = 'PAID';
      else if (totalPaid > 0) status = 'PARTIAL';
      
      await supabase.from('fee_installments').update({ status }).eq('id', paymentData.installment_id);
    }

    // Fetch the full income rows with entity details to return
    const { data: fullIncomes } = await supabase
      .from('incomes')
      .select(`*, entities(name, description, has_gst), fee_installments(name)`)
      .in('id', incomes.map(i => i.id));

    return fullIncomes || incomes;
  },

  getDashboardStats: async (startDate?: Date, endDate?: Date) => {
    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const todayEnd = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999);
    
    // Default to 'All Time' if no start date is provided (1970)
    const p_start_date = startDate ? startDate.toISOString() : new Date('1970-01-01').toISOString();
    const p_end_date = endDate ? endDate.toISOString() : new Date().toISOString();
    
    const { data, error } = await supabase.rpc('get_dashboard_metrics', {
      p_start_date,
      p_end_date,
      p_today_start: todayStart.toISOString(),
      p_today_end: todayEnd.toISOString()
    });

    if (error) {
      console.error('RPC Error:', error);
      throw new Error('Failed to load dashboard metrics. Did you run the SQL migration?');
    }

    const recentExpensesData = await api.getRecentExpenses();

    const entityBreakdown = (data.entities || []).map((e: any) => ({
      ...e,
      pending: Math.max(0, e.expected - e.collected)
    }));

    const batchesData = (data.batches || []).map((b: any) => ({
      ...b,
      pending: Math.max(0, b.expected - b.collected)
    }));

    return {
      activeStudents: data.activeStudents || 0,
      totalCollectionsToday: data.totalCollectionsToday || 0,
      pendingFees: data.pendingFees || 0,
      totalOverdue: data.totalOverdue || 0,
      totalExpensesThisMonth: data.totalExpensesThisMonth || 0,
      pendingExpensesCount: data.pendingExpensesCount || 0,
      netProfit: data.netProfit || 0,
      categoryData: data.categoryData || [],
      monthlyData: data.monthlyData || [],
      entityBreakdown,
      batches: batchesData,
      expenseCategoryData: data.expenseCategoryData || [],
      collectionStatusData: data.collectionStatusData || [],
      recentExpenses: recentExpensesData
    };
  },

  getRecentExpenses: async () => {
    const { data, error } = await supabase
      .from('expenses')
      .select(`
        id,
        expense_date,
        amount,
        description,
        status,
        entity_id,
        category_id,
        entities ( name ),
        expense_categories ( name )
      `)
      .order('created_at', { ascending: false })
      .limit(10);
    if (error) throw error;
    return (data || []).map((e: any) => ({
      id: e.id,
      date: e.expense_date,
      entity: e.entities?.name || 'N/A',
      category: e.expense_categories?.name || 'N/A',
      description: e.description,
      amount: Number(e.amount),
      status: e.status
    }));
  },

  getDefaulters: async (entityId?: string) => {
    const today = new Date().toISOString().split('T')[0];
    
    let query = supabase
      .from('fee_installments')
      .select(`
        *,
        fee_structures!inner (
          fee_components!inner (entity_id),
          students!inner (
            *,
            batches (name)
          )
        ),
        incomes (amount, status)
      `)
      .lt('due_date', today)
      .neq('status', 'PAID')
      .order('due_date', { ascending: true });

    if (entityId && entityId !== 'all') {
      query = query.eq('fee_structures.fee_components.entity_id', entityId);
    }
      
    const { data: overdueInstallments, error } = await query;
      
    if (error) throw error;
    
    const defaulters = overdueInstallments.map(inst => {
      const paid = inst.incomes?.filter((inc: any) => inc.status === 'ACTIVE').reduce((sum: number, inc: any) => sum + Number(inc.amount), 0) || 0;
      const amountOwed = Number(inst.amount_due) - paid;
      return {
        ...inst,
        amountOwed
      };
    }).filter(inst => inst.amountOwed > 0);
    
    return defaulters;
  },

  getPendingFeesReport: async () => {
    // Paginate through all fee_structures to bypass PostgREST's 1000-row per-request limit
    const allRows: any[] = [];
    const limit = 1000;
    let page = 0;

    while (true) {
      const start = page * limit;
      const end = start + limit - 1;

      const { data, error } = await supabase
        .from('fee_structures')
        .select(`
          id,
          total_amount,
          discount_amount,
          discount_reason,
          students!inner (
            id,
            name,
            admission_number,
            contact_number,
            enrollment_date,
            batches (name),
            incomes (
              id,
              amount,
              status,
              installment_id,
              income_allocations (fee_component_id, amount)
            )
          ),
          fee_components (
            id,
            category_name,
            amount,
            entity_id,
            entities (id, name)
          ),
          fee_installments (
            id,
            amount_due,
            due_date,
            status
          )
        `)
        .order('id', { ascending: true })
        .range(start, end);

      if (error) throw error;
      if (!data || data.length === 0) break;

      allRows.push(...data);
      if (data.length < limit) break;
      page += 1;
    }

    return allRows.map((fs: any) => {
      const activeIncomes = (fs.students?.incomes || []).filter((inc: any) => inc.status === 'ACTIVE');
      const paidByInstallment = new Map<string, number>();
      const paidByComponent = new Map<string, number>();

      for (const inc of activeIncomes) {
        if (inc.installment_id) {
          paidByInstallment.set(
            inc.installment_id,
            (paidByInstallment.get(inc.installment_id) || 0) + Number(inc.amount || 0)
          );
        }
        for (const alloc of inc.income_allocations || []) {
          if (alloc.fee_component_id) {
            paidByComponent.set(
              alloc.fee_component_id,
              (paidByComponent.get(alloc.fee_component_id) || 0) + Number(alloc.amount || 0)
            );
          }
        }
      }

      const components = (fs.fee_components || []).map((fc: any) => {
        const paid = paidByComponent.get(fc.id) || 0;
        const amount = Number(fc.amount || 0);
        return {
          id: fc.id,
          category_name: fc.category_name || 'Uncategorized',
          entity_id: fc.entity_id || '',
          entity_name: fc.entities?.name || 'Unassigned',
          amount,
          paid,
          pending: Math.max(0, amount - paid),
        };
      });

      const installments = (fs.fee_installments || [])
        .map((inst: any) => {
          const paid = paidByInstallment.get(inst.id) || 0;
          const amountDue = Number(inst.amount_due || 0);
          return {
            id: inst.id,
            due_date: String(inst.due_date || '').split('T')[0],
            status: inst.status,
            amount_due: amountDue,
            paid,
            pending: Math.max(0, amountDue - paid),
          };
        })
        .filter((inst: any) => inst.pending > 0 && inst.status !== 'PAID')
        .sort((a: any, b: any) => a.due_date.localeCompare(b.due_date));

      const totalPaid = activeIncomes.reduce((s: number, inc: any) => s + Number(inc.amount || 0), 0);

      return {
        feeStructureId: fs.id,
        totalAmount: Number(fs.total_amount || 0),
        discountAmount: Number(fs.discount_amount || 0),
        totalPaid,
        netPending: Math.max(0, Number(fs.total_amount || 0) - totalPaid),
        student: {
          id: fs.students?.id,
          name: fs.students?.name || '',
          admission_number: fs.students?.admission_number || '',
          contact_number: fs.students?.contact_number || '',
          batch_name: fs.students?.batches?.name || '',
        },
        components,
        installments,
      };
    });
  },

  getTransactions: async (
    page: number = 1,
    limit: number = 10,
    searchTerm: string = '',
    entityId?: string,
    startDate?: string,
    endDate?: string,
    paymentMode?: string,
    status: string = 'ACTIVE'
  ) => {
    const start = (page - 1) * limit;
    const end = start + limit - 1;

    let query = supabase
      .from('incomes')
      .select(`
        *,
        students!inner (
          name,
          admission_number,
          batches (name)
        ),
        entities (name, description, has_gst)
      `, { count: 'exact' });

    if (entityId) {
      query = query.eq('entity_id', entityId);
    }
    
    if (status) {
      query = query.eq('status', status);
    }
    
    if (startDate) {
      // Assuming startDate is ISO string (e.g. YYYY-MM-DD or YYYY-MM-DDT00:00:00Z)
      query = query.gte('created_at', startDate);
    }
    
    if (endDate) {
      // Make sure endDate covers the whole day if it's just a date
      query = query.lte('created_at', endDate);
    }
    
    if (paymentMode) {
      query = query.eq('payment_mode', paymentMode);
    }

    if (searchTerm) {
      query = query.ilike('students.name', `%${searchTerm}%`);
    }

    const { data, error, count } = await query
      .order('created_at', { ascending: false })
      .range(start, end);

    if (error) throw error;
    return {
      data: data || [],
      count: count || 0,
      totalPages: count ? Math.ceil(count / limit) : 0
    };
  },

  exportAllTransactions: async (
    entityId?: string,
    startDate?: string,
    endDate?: string,
    paymentMode?: string
  ) => {
    let allData: any[] = [];
    let page = 0;
    const limit = 1000;
    
    while (true) {
      const start = page * limit;
      const end = start + limit - 1;
      
      let query = supabase
        .from('incomes')
        .select(`
          *,
          students!inner (
            name,
            admission_number,
            batches (name)
          ),
          entities (name, description, has_gst)
        `)
        .order('created_at', { ascending: false })
        .eq('status', 'ACTIVE')
        .range(start, end);

      if (entityId && entityId !== 'all') {
        query = query.eq('entity_id', entityId);
      }
      
      if (startDate) {
        query = query.gte('created_at', startDate);
      }
      
      if (endDate) {
        query = query.lte('created_at', endDate);
      }
      
      if (paymentMode && paymentMode !== 'all') {
        query = query.eq('payment_mode', paymentMode);
      }

      const { data, error } = await query;
      
      if (error) throw error;
      if (!data || data.length === 0) break;
      
      allData = [...allData, ...data];
      if (data.length < limit) break;
      page++;
    }
    
    return allData;
  },

  deleteTransaction: async (id: string, userId?: string) => {
    // 1. Mark as deleted
    const { data, error } = await supabase
      .from('incomes')
      .update({
        status: 'DELETED',
        deleted_at: new Date().toISOString(),
        deleted_by: userId || null
      })
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;

    // 2. Recalculate installment status if it belongs to an installment
    if (data.installment_id) {
      const { data: allIncomes } = await supabase
        .from('incomes')
        .select('amount')
        .eq('installment_id', data.installment_id)
        .eq('status', 'ACTIVE');
        
      const totalPaid = allIncomes?.reduce((acc, curr) => acc + Number(curr.amount), 0) || 0;
      const { data: inst } = await supabase.from('fee_installments').select('amount_due').eq('id', data.installment_id).single();
      
      if (inst) {
        let status = 'PENDING';
        if (totalPaid >= Number(inst.amount_due)) status = 'PAID';
        else if (totalPaid > 0) status = 'PARTIAL';
        
        await supabase.from('fee_installments').update({ status }).eq('id', data.installment_id);
      }
    }

    return data;
  },

  getTransactionStats: async (
    entityId?: string,
    startDate?: string,
    endDate?: string,
    paymentMode?: string,
    searchTerm?: string
  ) => {
    const { data, error } = await supabase.rpc('get_transaction_stats', {
      p_entity_id: entityId || null,
      p_start_date: startDate || null,
      p_end_date: endDate || null,
      p_payment_mode: paymentMode || null,
      p_search_term: searchTerm || null
    });
    
    if (error) {
      console.warn('RPC get_transaction_stats failed, falling back to client-side aggregation:', error);
      let query = supabase.from('incomes').select('amount, payment_mode, entity_id, status, created_at, students!inner(name, entities(name))').eq('status', 'ACTIVE');
      
      if (startDate) query = query.gte('created_at', startDate);
      if (endDate) query = query.lte('created_at', endDate);
      if (entityId && entityId !== 'all') query = query.eq('entity_id', entityId);
      if (paymentMode && paymentMode !== 'all') query = query.eq('payment_mode', paymentMode);
      if (searchTerm) query = query.ilike('students.name', `%${searchTerm}%`);
      
      const { data: incomes, error: fetchError } = await query;
      if (fetchError) throw fetchError;
      
      let totalAmount = 0;
      const entityMap: Record<string, number> = {};
      
      incomes?.forEach((inc: any) => {
        const amt = Number(inc.amount) || 0;
        totalAmount += amt;
        const entName = inc.students?.entities?.name || 'Unknown Entity';
        entityMap[entName] = (entityMap[entName] || 0) + amt;
      });
      
      const entityBreakdown = Object.entries(entityMap).map(([entityName, amount]) => ({ entityName, amount }));
      return { totalAmount, entityBreakdown };
    }
    
    return data;
  },

  // REPORTS APIs
  getDCRReport: async (startDate?: string, endDate?: string, entityId?: string) => {
    const { data, error } = await supabase.rpc('get_dcr_report', {
      p_start_date: startDate || null,
      p_end_date: endDate || null,
      p_entity_id: entityId || null
    });
    
    if (error) {
      console.warn('RPC get_dcr_report failed, falling back to client-side aggregation:', error);
      let query = supabase.from('incomes').select('amount, payment_mode, created_at').eq('status', 'ACTIVE');
      
      if (startDate) query = query.gte('created_at', startDate);
      if (endDate) query = query.lte('created_at', endDate);
      if (entityId && entityId !== 'all') query = query.eq('entity_id', entityId);
      
      const { data: incomes, error: fetchError } = await query;
      if (fetchError) throw fetchError;
      
      const grouped: Record<string, { collection_date: string, payment_mode: string, total_amount: number }> = {};
      
      incomes.forEach((inc: any) => {
        const date = new Date(inc.created_at).toISOString().split('T')[0];
        const mode = inc.payment_mode || 'UNKNOWN';
        const key = `${date}_${mode}`;
        
        if (!grouped[key]) {
          grouped[key] = { collection_date: date, payment_mode: mode, total_amount: 0 };
        }
        grouped[key].total_amount += Number(inc.amount) || 0;
      });
      
      return Object.values(grouped).sort((a, b) => b.collection_date.localeCompare(a.collection_date) || a.payment_mode.localeCompare(b.payment_mode));
    }
    
    return data;
  },

  getComponentRevenueReport: async (startDate?: string, endDate?: string, entityId?: string, paymentMode?: string) => {
    let query = supabase
      .from('income_allocations')
      .select('amount, fee_components!inner(category_name), incomes!inner(created_at, entity_id, payment_mode, status)')
      .eq('incomes.status', 'ACTIVE');

    if (startDate) query = query.gte('incomes.created_at', startDate);
    if (endDate) query = query.lte('incomes.created_at', endDate);
    if (entityId) query = query.eq('incomes.entity_id', entityId);
    if (paymentMode) query = query.eq('incomes.payment_mode', paymentMode);

    const { data, error } = await query;
    if (error) throw error;

    const summary: Record<string, number> = {};
    data.forEach((row: any) => {
      const cat = row.fee_components?.category_name || 'Uncategorized';
      summary[cat] = (summary[cat] || 0) + Number(row.amount);
    });

    return {
      summary: Object.entries(summary)
        .map(([category_name, total_amount]) => ({ category_name, total_amount }))
        .sort((a, b) => b.total_amount - a.total_amount),
      rawData: data
    };
  },

  getExpenseSummaryReport: async (startDate?: string, endDate?: string, entityId?: string, paymentMode?: string) => {
    let query = supabase
      .from('expenses')
      .select('amount, expense_date, created_at, entity_id, status, payment_mode, expense_categories!inner(name)')
      .in('status', ['APPROVED', 'PAID']);

    if (startDate) query = query.gte('expense_date', startDate);
    if (endDate) query = query.lte('expense_date', endDate);
    if (entityId) query = query.eq('entity_id', entityId);
    if (paymentMode) query = query.eq('payment_mode', paymentMode);

    const { data, error } = await query;
    if (error) throw error;

    const categorySummary: Record<string, number> = {};
    const modeSummary: Record<string, number> = {};

    data.forEach((row: any) => {
      const cat = row.expense_categories?.name || 'Uncategorized';
      const mode = row.payment_mode || 'CASH';
      
      categorySummary[cat] = (categorySummary[cat] || 0) + Number(row.amount);
      modeSummary[mode] = (modeSummary[mode] || 0) + Number(row.amount);
    });

    return {
      byCategory: Object.entries(categorySummary)
        .map(([category_name, total_amount]) => ({ category_name, total_amount }))
        .sort((a, b) => b.total_amount - a.total_amount),
      byMode: Object.entries(modeSummary)
        .map(([payment_mode, total_amount]) => ({ payment_mode, total_amount }))
        .sort((a, b) => b.total_amount - a.total_amount),
      rawData: data
    };
  },

  getStudentBalancesReport: async (batchId?: string) => {
    let query = supabase
      .from('students')
      .select(`
        id,
        name,
        contact_number,
        enrollment_date,
        batches (name),
        fee_structures (total_amount),
        incomes (amount, payment_mode, status)
      `)
      .order('name');
      
    if (batchId && batchId !== 'all') {
      query = query.eq('batch_id', batchId);
    }
    
    let allData: any[] = [];
    let page = 0;
    const limit = 1000;
    
    while (true) {
      const start = page * limit;
      const end = start + limit - 1;
      
      const { data, error } = await query.range(start, end);
      if (error) throw error;
      if (!data || data.length === 0) break;
      
      allData = [...allData, ...data];
      if (data.length < limit) break;
      page++;
    }
    
    return allData.map(student => {
      const totalFee = student.fee_structures?.[0]?.total_amount || 0;
      let paidCash = 0;
      let paidBank = 0;
      let totalPaid = 0;
      
      (student.incomes || []).forEach((income: any) => {
        if (income.status !== 'ACTIVE') return;
        const amt = Number(income.amount) || 0;
        totalPaid += amt;
        if (income.payment_mode === 'CASH') paidCash += amt;
        else if (income.payment_mode === 'BANK') paidBank += amt;
      });
      
      const balance = Number(totalFee) - totalPaid;
      
      return {
        student_id: student.id,
        student_name: student.name,
        batch_name: student.batches?.name || 'Unknown',
        contact_number: student.contact_number,
        enrollment_date: student.enrollment_date,
        total_fee: Number(totalFee),
        paid_cash: paidCash,
        paid_bank: paidBank,
        total_paid: totalPaid,
        balance: balance
      };
    });
  },

  exportAllDefaulters: async (entityId?: string) => {
    // Fetches all defaulters using pagination to bypass 1000 row limits
    const today = new Date().toISOString().split('T')[0];
    let allData: any[] = [];
    let page = 0;
    const limit = 1000;
    
    while (true) {
      const start = page * limit;
      const end = start + limit - 1;
      
      let query = supabase
        .from('fee_installments')
        .select(`
          *,
          fee_structures!inner (
            students!inner (
              *,
              entities (name),
              batches (name)
            )
          ),
          incomes (amount, status)
        `)
        .lt('due_date', today)
        .neq('status', 'PAID')
        .order('due_date', { ascending: true })
        .range(start, end);

      if (entityId) {
        // We have to filter by entity_id on students table
        query = query.eq('fee_structures.students.entity_id', entityId);
      }

      const { data, error } = await query;
      
      if (error) throw error;
      
      if (!data || data.length === 0) break;
      
      const processed = data.map(inst => {
        const paid = inst.incomes?.filter((inc: any) => inc.status === 'ACTIVE').reduce((sum: number, inc: any) => sum + Number(inc.amount), 0) || 0;
        const amountOwed = Number(inst.amount_due) - paid;
        return {
          ...inst,
          amountOwed
        };
      }).filter(inst => inst.amountOwed > 0);
      
      allData = [...allData, ...processed];
      
      if (data.length < limit) break; // Last page
      page++;
    }
    
    return allData;
  },

  // EXPENSE APIs
  getExpenseCategories: async () => {
    const { data, error } = await supabase.from('expense_categories').select('*').order('name');
    if (error) throw error;
    return data;
  },

  createExpenseCategory: async (name: string, description: string = '') => {
    const { data, error } = await supabase.from('expense_categories').insert([{ name, description }]).select();
    if (error) throw error;
    return data[0];
  },

  updateExpenseCategory: async (id: string, name: string, description: string = '') => {
    const { data, error } = await supabase.from('expense_categories').update({ name, description }).eq('id', id).select();
    if (error) throw error;
    return data[0];
  },

  deleteExpenseCategory: async (id: string) => {
    const { error } = await supabase.from('expense_categories').delete().eq('id', id);
    if (error) throw error;
  },

  getEntities: async () => {
    const { data, error } = await supabase.from('entities').select('*').order('name');
    if (error) throw error;
    // Deduplicate by name in case seed ran multiple times
    const seen = new Map<string, Entity>();
    (data as Entity[])?.forEach(e => { if (!seen.has(e.name)) seen.set(e.name, e); });
    return Array.from(seen.values()) as Entity[];
  },

  deleteExpense: async (id: string) => {
    const { error } = await supabase.from('expenses').delete().eq('id', id);
    if (error) throw error;
  },

  deleteMultipleExpenses: async (ids: string[]) => {
    if (!ids || ids.length === 0) return;
    const { error } = await supabase.from('expenses').delete().in('id', ids);
    if (error) throw error;
  },


  getExpenses: async (
    page: number = 1,
    limit: number = 10,
    searchTerm: string = '',
    entityId: string = '',
    categoryId: string = '',
    status: string = '',
    startDate: string = '',
    endDate: string = ''
  ) => {
    const start = (page - 1) * limit;
    const end = start + limit - 1;

    let query = supabase
      .from('expenses')
      .select(`
        *,
        entities (name, description),
        batches (name),
        expense_categories (name),
        submitted_by_profile:profiles!expenses_submitted_by_fkey (name),
        approved_by_profile:profiles!expenses_approved_by_fkey (name)
      `, { count: 'exact' });

    if (searchTerm) query = query.ilike('description', `%${searchTerm}%`);
    if (entityId) query = query.eq('entity_id', entityId);
    if (categoryId) query = query.eq('category_id', categoryId);
    if (status) query = query.eq('status', status);
    if (startDate) query = query.gte('expense_date', startDate);
    if (endDate) query = query.lte('expense_date', endDate);

    const { data, error, count } = await query
      .order('created_at', { ascending: false })
      .range(start, end);

    if (error) throw error;
    return {
      data: data || [],
      count: count || 0,
      totalPages: count ? Math.ceil(count / limit) : 0
    };
  },

  getExpenseStats: async (
    entityId: string = '',
    categoryId: string = '',
    status: string = '',
    startDate: string = '',
    endDate: string = '',
    searchTerm: string = ''
  ) => {
    const { data, error } = await supabase.rpc('get_expense_stats', {
      p_entity_id: entityId || null,
      p_category_id: categoryId || null,
      p_status: status || null,
      p_start_date: startDate || null,
      p_end_date: endDate || null,
      p_search_term: searchTerm || null
    });
    
    if (error) {
      console.warn('RPC Error (get_expense_stats), falling back to client-side aggregation:', error);
      
      let query = supabase.from('expenses').select('amount, status');
      
      if (entityId) query = query.eq('entity_id', entityId);
      if (categoryId) query = query.eq('category_id', categoryId);
      if (status) query = query.eq('status', status);
      if (startDate) query = query.gte('expense_date', startDate);
      if (endDate) query = query.lte('expense_date', endDate);
      if (searchTerm) query = query.ilike('description', `%${searchTerm}%`);
      
      const { data: expenses, error: fetchError } = await query;
      
      if (fetchError || !expenses) {
        return { totalAmount: 0, pendingCount: 0 };
      }
      
      let totalAmount = 0;
      let pendingCount = 0;
      
      expenses.forEach(exp => {
        if (exp.status !== 'REJECTED') {
          totalAmount += Number(exp.amount) || 0;
        }
        if (exp.status === 'PENDING') {
          pendingCount++;
        }
      });
      
      return { totalAmount, pendingCount };
    }
    
    return data;
  },

  generateExpenseVoucherNumber: async (entityName: string) => {
    const initials = entityName ? entityName.split(' ').filter(w => w.length > 0).map(w => w[0]).join('').substring(0, 3).toUpperCase() : 'ORG';
    const year = new Date().getFullYear();
    const prefix = `${initials}-VCH-${year}`;

    const { data, error } = await supabase
      .from('expenses')
      .select('voucher_number')
      .ilike('voucher_number', `${prefix}-%`)
      .order('voucher_number', { ascending: false })
      .limit(1);
    
    if (error) throw error;
    
    if (data && data.length > 0 && data[0].voucher_number) {
      const lastNumber = data[0].voucher_number;
      const parts = lastNumber.split('-');
      // Expected format: ABC-VCH-YYYY-XXXX (4 parts)
      if (parts.length === 4) {
        const seq = parseInt(parts[3], 10);
        if (!isNaN(seq)) {
          return `${prefix}-${String(seq + 1).padStart(4, '0')}`;
        }
      }
    }
    
    return `${prefix}-0001`;
  },

  uploadReceiptImage: async (file: File) => {
    // Dynamically import image compression so it doesn't block initial load if not needed
    const imageCompression = (await import('browser-image-compression')).default;
    
    let fileToUpload = file;
    // Only compress if it's an image
    if (file.type.startsWith('image/')) {
      const options = {
        maxSizeMB: 1,
        maxWidthOrHeight: 1920,
        useWebWorker: true,
      };
      try {
        fileToUpload = await imageCompression(file, options);
      } catch (error) {
        console.warn('Image compression failed, using original file', error);
      }
    }

    const fileExt = fileToUpload.name.split('.').pop() || 'jpg';
    const fileName = `${Math.random().toString(36).substring(2)}.${fileExt}`;
    const filePath = `${fileName}`;

    const { error: uploadError } = await supabase.storage.from('receipts').upload(filePath, fileToUpload);
    if (uploadError) throw uploadError;

    const { data } = supabase.storage.from('receipts').getPublicUrl(filePath);
    return data.publicUrl;
  },

  submitExpense: async (expenseData: any) => {
    const { data, error } = await supabase.from('expenses').insert([expenseData]).select().single();
    if (error) throw error;
    return data;
  },

  notifyExpenseManager: async (amount: number, category: string, date: string) => {
    const response = await fetch(`${getApiBaseUrl()}/api/notify-expense`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ amount, category, date }),
    });

    if (!response.ok) {
      throw new Error('Failed to notify manager');
    }
    return response.json();
  },

  updateExpenseStatus: async (id: string, status: string, approved_by?: string) => {
    const updateData: any = { status };
    if (approved_by) updateData.approved_by = approved_by;
    
    const { data, error } = await supabase
      .from('expenses')
      .update(updateData)
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  getAccountantUsers: async () => {
    const data = await serverApiRequest<{ users: StaffAccount[] }>(
      '/api/users',
      { method: 'GET' },
      'Failed to load accountant accounts'
    );
    return data.users || [];
  },

  createStaffUser: async (userData: {name: string, email: string, password: string, role: string}) => {
    return serverApiRequest(
      '/api/users',
      {
        method: 'POST',
        body: JSON.stringify(userData),
      },
      `Failed to create ${userData.role}`
    );
  },

  resetStaffPassword: async (userId: string, password: string) => {
    return serverApiRequest<{ message: string }>(
      `/api/users/${userId}/password`,
      {
        method: 'PATCH',
        body: JSON.stringify({ password }),
      },
      'Failed to reset password'
    );
  },

  setStaffLockStatus: async (userId: string, locked: boolean) => {
    return serverApiRequest<{ message: string; is_locked: boolean; banned_until: string | null }>(
      `/api/users/${userId}/lock`,
      {
        method: 'PATCH',
        body: JSON.stringify({ locked }),
      },
      locked ? 'Failed to lock account' : 'Failed to unlock account'
    );
  },

  deleteStaffUser: async (userId: string) => {
    return serverApiRequest<{ message: string }>(
      `/api/users/${userId}`,
      { method: 'DELETE' },
      'Failed to delete account'
    );
  },

  // HOSTEL MANAGEMENT APIs
  getHostels: async () => {
    const { data, error } = await supabase.from('hostels').select('*').order('name');
    if (error) throw error;
    return data;
  },

  createHostel: async (hostelData: { name: string; capacity?: number | null; address?: string }) => {
    const { data, error } = await supabase.from('hostels').insert([hostelData]).select().single();
    if (error) throw error;
    return data;
  },

  updateHostel: async (id: string, hostelData: { name: string; capacity?: number | null; address?: string }) => {
    const { data, error } = await supabase.from('hostels').update(hostelData).eq('id', id).select().single();
    if (error) throw error;
    return data;
  },

  deleteHostel: async (id: string) => {
    const { error } = await supabase.from('hostels').delete().eq('id', id);
    if (error) throw error;
  },

  getVendors: async () => {
    const { data, error } = await supabase.from('hostel_vendors').select('*').order('name');
    if (error) throw error;
    return data;
  },

  createVendor: async (vendorData: { name: string; contact_number?: string; address?: string }) => {
    const { data, error } = await supabase.from('hostel_vendors').insert([vendorData]).select().single();
    if (error) throw error;
    return data;
  },

  updateVendor: async (id: string, vendorData: { name: string; contact_number?: string; address?: string }) => {
    const { data, error } = await supabase.from('hostel_vendors').update(vendorData).eq('id', id).select().single();
    if (error) throw error;
    return data;
  },

  deleteVendor: async (id: string) => {
    const { error } = await supabase.from('hostel_vendors').delete().eq('id', id);
    if (error) throw error;
  },

  getItems: async () => {
    const { data, error } = await supabase.from('hostel_items').select('*').order('name');
    if (error) throw error;
    return data;
  },

  createItem: async (itemData: { name: string; category?: string; default_unit?: string }) => {
    const { data, error } = await supabase.from('hostel_items').insert([itemData]).select().single();
    if (error) throw error;
    return data;
  },

  updateItem: async (id: string, itemData: { name: string; category?: string; default_unit?: string }) => {
    const { data, error } = await supabase.from('hostel_items').update(itemData).eq('id', id).select().single();
    if (error) throw error;
    return data;
  },

  deleteItem: async (id: string) => {
    const { error } = await supabase.from('hostel_items').delete().eq('id', id);
    if (error) throw error;
  },

  getPurchases: async () => {
    const { data, error } = await supabase
      .from('hostel_purchases')
      .select(`
        *,
        vendor:hostel_vendors(name),
        items:hostel_purchase_items(
          *,
          item:hostel_items(name)
        )
      `)
      .order('purchase_date', { ascending: false });
    if (error) throw error;
    return data;
  },

  createPurchase: async (
    purchaseData: { vendor_id: string; purchase_date: string; total_amount: number; notes: string },
    items: { item_id: string; quantity: number; unit: string; price_per_unit: number; total_price: number }[]
  ) => {
    // 1. Create Purchase
    const { data: purchase, error: purchaseError } = await supabase
      .from('hostel_purchases')
      .insert([purchaseData])
      .select()
      .single();
    if (purchaseError) throw purchaseError;

    // 2. Create Purchase Items
    if (items.length > 0) {
      const itemsData = items.map(item => ({
        ...item,
        purchase_id: purchase.id
      }));
      const { error: itemsError } = await supabase
        .from('hostel_purchase_items')
        .insert(itemsData);
      if (itemsError) throw itemsError;
    }

    return purchase;
  },

  deletePurchase: async (id: string) => {
    // Delete items first in case there is no cascade delete
    await supabase.from('hostel_purchase_items').delete().eq('purchase_id', id);
    const { error } = await supabase.from('hostel_purchases').delete().eq('id', id);
    if (error) throw error;
  },

  // --- Payroll Module ---
  getPayrollEmployees: async (filters?: { status?: string; entity_id?: string }) => {
    let query = supabase
      .from('payroll_employees')
      .select('*, entity:entities(id, name)')
      .order('created_at', { ascending: false });

    if (filters?.status) {
      query = query.eq('status', filters.status);
    }
    if (filters?.entity_id) {
      query = query.eq('entity_id', filters.entity_id);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data;
  },

  createPayrollEmployee: async (employeeData: any) => {
    const { data, error } = await supabase
      .from('payroll_employees')
      .insert([employeeData])
      .select('*, entity:entities(id, name)')
      .single();
    if (error) throw error;
    return data;
  },

  updatePayrollEmployee: async (id: string, employeeData: any) => {
    const { data, error } = await supabase
      .from('payroll_employees')
      .update(employeeData)
      .eq('id', id)
      .select('*, entity:entities(id, name)')
      .single();
    if (error) throw error;
    return data;
  },

  deletePayrollEmployee: async (id: string) => {
    const { error } = await supabase
      .from('payroll_employees')
      .delete()
      .eq('id', id);
    if (error) throw error;
  },

  // --- Payroll Advances ---
  getPayrollAdvances: async (filters?: { status?: string; employee_id?: string }) => {
    let query = supabase
      .from('payroll_advances')
      .select('*, employee:payroll_employees(*, entity:entities(name)), installments:payroll_advance_installments(*)')
      .order('created_at', { ascending: false });

    if (filters?.status) {
      query = query.eq('status', filters.status);
    }
    if (filters?.employee_id) {
      query = query.eq('employee_id', filters.employee_id);
    }

    const { data, error } = await query;
    if (error) throw error;
    return data;
  },

  createPayrollAdvance: async (advanceInput: {
    employee_id: string;
    advance_amount: number;
    advance_date: string;
    deduction_start_month: string;
    installments_count: number;
    installment_amount: number;
    payment_mode: string;
    notes?: string;
  }) => {
    // 1. Create the advance record
    const { data: advance, error: advError } = await supabase
      .from('payroll_advances')
      .insert([{
        employee_id: advanceInput.employee_id,
        advance_amount: advanceInput.advance_amount,
        advance_date: advanceInput.advance_date,
        deduction_start_month: advanceInput.deduction_start_month,
        installments_count: advanceInput.installments_count,
        installment_amount: advanceInput.installment_amount,
        payment_mode: advanceInput.payment_mode,
        notes: advanceInput.notes || null,
        status: 'active',
        recovered_amount: 0
      }])
      .select('*, employee:payroll_employees(*)')
      .single();

    if (advError) throw advError;

    // 2. Generate installment schedule
    const installments = [];
    const [startYear, startMonth] = advanceInput.deduction_start_month.split('-').map(Number);
    let remaining = advanceInput.advance_amount;

    for (let i = 0; i < advanceInput.installments_count; i++) {
      const monthOffset = (startMonth - 1 + i);
      const year = startYear + Math.floor(monthOffset / 12);
      const month = (monthOffset % 12) + 1;
      const monthStr = `${year}-${String(month).padStart(2, '0')}`;
      
      const isLast = i === advanceInput.installments_count - 1;
      const instAmt = isLast ? remaining : Math.min(remaining, advanceInput.installment_amount);
      remaining -= instAmt;

      installments.push({
        advance_id: advance.id,
        installment_number: i + 1,
        month_year: monthStr,
        amount: instAmt,
        status: 'pending'
      });
    }

    if (installments.length > 0) {
      const { error: instError } = await supabase
        .from('payroll_advance_installments')
        .insert(installments);
      if (instError) throw instError;
    }

    return advance;
  },

  updateInstallmentStatus: async (installmentId: string, status: 'pending' | 'recovered' | 'skipped' | 'cancelled', advanceId: string) => {
    const { error } = await supabase
      .from('payroll_advance_installments')
      .update({
        status,
        recovered_at: status === 'recovered' ? new Date().toISOString() : null
      })
      .eq('id', installmentId);
    if (error) throw error;

    // Recalculate advance recovered_amount and status
    const { data: allInsts, error: fetchErr } = await supabase
      .from('payroll_advance_installments')
      .select('amount, status')
      .eq('advance_id', advanceId);
    if (fetchErr) throw fetchErr;

    const recoveredTotal = (allInsts || [])
      .filter((ins: any) => ins.status === 'recovered')
      .reduce((sum: number, ins: any) => sum + Number(ins.amount), 0);

    const allRecoveredOrCancelled = (allInsts || []).length > 0 &&
      (allInsts || []).every((ins: any) => ins.status === 'recovered' || ins.status === 'cancelled');

    await supabase
      .from('payroll_advances')
      .update({
        recovered_amount: recoveredTotal,
        status: allRecoveredOrCancelled ? 'completed' : 'active'
      })
      .eq('id', advanceId);
  },

  cancelPayrollAdvance: async (id: string) => {
    await supabase
      .from('payroll_advance_installments')
      .update({ status: 'cancelled' })
      .eq('advance_id', id)
      .eq('status', 'pending');

    const { error } = await supabase
      .from('payroll_advances')
      .update({ status: 'cancelled' })
      .eq('id', id);
    if (error) throw error;
  },

  // --- Monthly Payroll Finalization & Reporting ---
  getMonthlyPayrollRecords: async (monthYear: string, entityId?: string, paymentMode?: string) => {
    let query = supabase
      .from('payroll_monthly_records')
      .select('*, employee:payroll_employees(*, entity:entities(id, name))')
      .eq('month_year', monthYear);

    const { data: records, error } = await query;
    if (error) throw error;

    let filtered = records || [];
    if (entityId && entityId !== 'all') {
      filtered = filtered.filter((r: any) => r.employee?.entity_id === entityId);
    }
    if (paymentMode && paymentMode !== 'all') {
      filtered = filtered.filter((r: any) => r.payment_mode === paymentMode);
    }

    return filtered;
  },

  saveMonthlyPayrollRecord: async (record: any) => {
    const { data, error } = await supabase
      .from('payroll_monthly_records')
      .upsert([record], { onConflict: 'employee_id,month_year' })
      .select('*, employee:payroll_employees(*, entity:entities(id, name))')
      .single();
    if (error) throw error;
    return data;
  },

  saveBatchMonthlyPayrollRecords: async (records: any[]) => {
    if (records.length === 0) return [];
    const { data, error } = await supabase
      .from('payroll_monthly_records')
      .upsert(records, { onConflict: 'employee_id,month_year' })
      .select('*, employee:payroll_employees(*, entity:entities(id, name))');
    if (error) throw error;
    return data;
  },

  getScheduledInstallmentsForMonth: async (monthYear: string) => {
    const { data, error } = await supabase
      .from('payroll_advance_installments')
      .select('*, advance:payroll_advances(*, employee:payroll_employees(*))')
      .eq('month_year', monthYear)
      .in('status', ['pending', 'recovered']);
    if (error) throw error;
    return data;
  },

  // --- Payroll Tax & Statutory Settings ---
  getPayrollTaxSettings: async () => {
    const { data, error } = await supabase
      .from('payroll_tax_settings')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      // Default fallback
      return {
        id: 'default',
        tds_threshold: 50000,
        tds_rate_percent: 10,
        pt_threshold: 15000,
        pt_flat_amount: 200,
        free_leaves_per_month: 2
      };
    }
    return data;
  },

  updatePayrollTaxSettings: async (settings: {
    tds_threshold: number;
    tds_rate_percent: number;
    pt_threshold: number;
    pt_flat_amount: number;
    free_leaves_per_month: number;
  }) => {
    const { data, error } = await supabase
      .from('payroll_tax_settings')
      .upsert([{ id: 'default', ...settings, updated_at: new Date().toISOString() }])
      .select()
      .single();

    if (error) throw error;
    return data;
  },

  // --- Payroll Daily Attendance Management ---
  getAttendanceByDate: async (dateStr: string) => {
    const { data, error } = await supabase
      .from('payroll_attendance')
      .select('*, employee:payroll_employees(*, entity:entities(name))')
      .eq('attendance_date', dateStr);
    if (error) throw error;
    return data;
  },

  getAttendanceByMonth: async (yearMonth: string) => {
    // yearMonth = 'YYYY-MM'
    const startDate = `${yearMonth}-01`;
    // Last day of month
    const [y, m] = yearMonth.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    const endDate = `${yearMonth}-${String(lastDay).padStart(2, '0')}`;

    const { data, error } = await supabase
      .from('payroll_attendance')
      .select('*, employee:payroll_employees(*, entity:entities(name))')
      .gte('attendance_date', startDate)
      .lte('attendance_date', endDate);
    if (error) throw error;
    return data;
  },

  saveBatchAttendance: async (attendanceRecords: any[]) => {
    if (attendanceRecords.length === 0) return [];
    const { data, error } = await supabase
      .from('payroll_attendance')
      .upsert(attendanceRecords, { onConflict: 'employee_id,attendance_date' })
      .select('*, employee:payroll_employees(*, entity:entities(name))');
    if (error) throw error;
    return data;
  }
};
