import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { api } from '../api';
import type { Entity, Batch, StudentRemark } from '../api';
import { useAuth } from '../contexts/AuthContext';
import { ArrowLeft, Plus, Trash2, AlertCircle, CheckCircle2, Lock, MessageSquarePlus } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

interface InstallmentInput {
  id: string;
  dbId?: string;
  amount_due: number;
  due_date: string;
  paidAmount?: number;
}

interface FeeComponentInput {
  id: string;
  dbId?: string;
  category_name: string;
  amount: number;
  entity_id: string;
  paidAmount?: number;
}

export const OnboardStudent: React.FC = () => {
  const navigate = useNavigate();
  const { id: editStudentId } = useParams<{ id?: string }>();
  const isEditMode = Boolean(editStudentId);
  const { user } = useAuth();

  const [entities, setEntities] = useState<Entity[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loadingInitial, setLoadingInitial] = useState(isEditMode);
  const [feeStructureId, setFeeStructureId] = useState<string | null>(null);

  // Form State
  const [name, setName] = useState('');
  const [admissionNumber, setAdmissionNumber] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [enrollmentDate, setEnrollmentDate] = useState(new Date().toISOString().split('T')[0]);
  const [selectedBatch, setSelectedBatch] = useState('');
  const [isResidential, setIsResidential] = useState(false);
  const [isAc, setIsAc] = useState<boolean | null>(null);
  const [remarkText, setRemarkText] = useState('');
  const [remarkDate, setRemarkDate] = useState(new Date().toISOString().split('T')[0]);
  const [existingRemarks, setExistingRemarks] = useState<StudentRemark[]>([]);

  // Fee Breakdown State
  const [feeComponents, setFeeComponents] = useState<FeeComponentInput[]>([
    { id: Math.random().toString(36).substr(2, 9), category_name: 'Tuition Fee', amount: 0, entity_id: '' }
  ]);

  const handleResidentialChange = (val: boolean) => {
    setIsResidential(val);
    if (!val) {
      setIsAc(null);
      setFeeComponents(prev => prev.filter(c => {
        if (c.category_name.toLowerCase() === 'hostel fee' && !(c.paidAmount && c.paidAmount > 0)) {
          return false;
        }
        return true;
      }));
      return;
    }

    setFeeComponents(prev => {
      if (!prev.some(c => c.category_name.toLowerCase() === 'hostel fee')) {
        return [...prev, { id: Math.random().toString(36).substr(2, 9), category_name: 'Hostel Fee', amount: 0, entity_id: '' }];
      }
      return prev;
    });
  };

  const grossFee = feeComponents.reduce((sum, comp) => sum + (Number(comp.amount) || 0), 0);
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [discountReason, setDiscountReason] = useState<string>('');
  const [totalPaid, setTotalPaid] = useState<number>(0);
  const totalFee = Math.max(0, grossFee - (Number(discountAmount) || 0));

  // Installment State
  const [installments, setInstallments] = useState<InstallmentInput[]>([]);
  const [splitCount, setSplitCount] = useState<number>(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [admissionNumberError, setAdmissionNumberError] = useState('');
  const [error, setError] = useState('');

  // Fetch initial entities, batches, and (if editing) student record
  useEffect(() => {
    let active = true;
    const loadData = async () => {
      try {
        const [fetchedEntities, fetchedBatches] = await Promise.all([
          api.getEntities(),
          isEditMode ? api.getBatches() : api.getActiveBatches()
        ]);
        if (!active) return;
        setEntities(fetchedEntities);
        setBatches(fetchedBatches);

        if (editStudentId) {
          setLoadingInitial(true);
          const student = await api.getStudentFeeDetails(editStudentId);
          if (!active) return;

          setName(student.name || '');
          setAdmissionNumber(student.admission_number || '');
          setContactNumber(student.contact_number || '');
          setEnrollmentDate(student.enrollment_date ? student.enrollment_date.split('T')[0] : new Date().toISOString().split('T')[0]);
          setSelectedBatch(student.batch_id || '');
          const residential = Boolean(student.is_residential);
          setIsResidential(residential);
          setIsAc(residential ? (student.is_ac ?? null) : null);

          const activeIncomes = student.incomes || [];
          const paidSum = activeIncomes.reduce((sum: number, inc: any) => sum + Number(inc.amount || 0), 0);
          setTotalPaid(paidSum);

          const paidByComp = new Map<string, number>();
          const paidByInst = new Map<string, number>();
          for (const inc of activeIncomes) {
            if (inc.installment_id) {
              paidByInst.set(inc.installment_id, (paidByInst.get(inc.installment_id) || 0) + Number(inc.amount || 0));
            }
            for (const alloc of inc.income_allocations || []) {
              if (alloc.fee_component_id) {
                paidByComp.set(alloc.fee_component_id, (paidByComp.get(alloc.fee_component_id) || 0) + Number(alloc.amount || 0));
              }
            }
          }

          const structure = student.fee_structures?.[0];
          setFeeStructureId(structure?.id || null);
          setDiscountAmount(Number(structure?.discount_amount || 0));
          setDiscountReason(structure?.discount_reason || '');

          const loadedComps: FeeComponentInput[] = (structure?.fee_components || []).map((c: any) => ({
            id: c.id,
            dbId: c.id,
            category_name: c.category_name || '',
            amount: Number(c.amount || 0),
            entity_id: c.entity_id || '',
            paidAmount: paidByComp.get(c.id) || 0,
          }));
          if (loadedComps.length > 0) {
            setFeeComponents(loadedComps);
          }

          const loadedInsts: InstallmentInput[] = [...(structure?.fee_installments || [])]
            .sort((a: any, b: any) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime())
            .map((inst: any) => ({
              id: inst.id,
              dbId: inst.id,
              amount_due: Number(inst.amount_due || 0),
              due_date: inst.due_date ? String(inst.due_date).split('T')[0] : '',
              paidAmount: paidByInst.get(inst.id) || 0,
            }));
          setInstallments(loadedInsts);
          setSplitCount(loadedInsts.length || 1);

          try {
            const fetchedRemarks = await api.getStudentRemarks(editStudentId);
            if (active) setExistingRemarks(fetchedRemarks);
          } catch {
            // Gracefully ignore if student_remarks migration hasn't been run yet
          }
        }
      } catch (err: any) {
        console.error('Failed to load form data:', err);
        if (active) setError(err.message || 'Failed to load student data.');
      } finally {
        if (active) setLoadingInitial(false);
      }
    };

    loadData();
    return () => { active = false; };
  }, [editStudentId, isEditMode]);

  const selectedBatchObj = batches.find(b => b.id === selectedBatch);
  const batchDueDates = Array.isArray(selectedBatchObj?.installment_due_dates)
    ? selectedBatchObj.installment_due_dates
    : [];
  const hasBatchSchedule = batchDueDates.length > 0;
  const hasAnyPaidInstallment = installments.some(i => (i.paidAmount || 0) > 0);
  const lockBatchSchedule = hasBatchSchedule && (!isEditMode || !hasAnyPaidInstallment);

  // Auto-populate installments from batch schedule or fallback to auto-split (create mode only)
  useEffect(() => {
    if (isEditMode) return;

    if (hasBatchSchedule) {
      const count = batchDueDates.length;
      const baseAmount = totalFee > 0 ? Math.floor(totalFee / count) : 0;
      const remainder = totalFee > 0 ? totalFee % count : 0;

      const newInstallments: InstallmentInput[] = batchDueDates.map((dueDate, idx) => ({
        id: Math.random().toString(36).substr(2, 9),
        amount_due: totalFee > 0 ? (idx === count - 1 ? baseAmount + remainder : baseAmount) : 0,
        due_date: dueDate
      }));
      setSplitCount(count);
      setInstallments(newInstallments);
      return;
    }

    if (totalFee > 0 && splitCount > 0) {
      const baseAmount = Math.floor(totalFee / splitCount);
      const remainder = totalFee % splitCount;

      const newInstallments: InstallmentInput[] = Array.from({ length: splitCount }).map((_, idx) => {
        const date = new Date(enrollmentDate);
        date.setMonth(date.getMonth() + idx);

        return {
          id: Math.random().toString(36).substr(2, 9),
          amount_due: idx === splitCount - 1 ? baseAmount + remainder : baseAmount,
          due_date: date.toISOString().split('T')[0]
        };
      });
      setInstallments(newInstallments);
    } else {
      setInstallments([]);
    }
  }, [isEditMode, totalFee, splitCount, enrollmentDate, selectedBatch, hasBatchSchedule]);

  const handleBatchChange = (newBatchId: string) => {
    setSelectedBatch(newBatchId);
    if (!isEditMode) return;

    const nextBatch = batches.find(b => b.id === newBatchId);
    const nextDueDates = Array.isArray(nextBatch?.installment_due_dates)
      ? nextBatch.installment_due_dates
      : [];
    if (nextDueDates.length > 0 && !hasAnyPaidInstallment) {
      const count = nextDueDates.length;
      const baseAmount = totalFee > 0 ? Math.floor(totalFee / count) : 0;
      const remainder = totalFee > 0 ? totalFee % count : 0;
      setSplitCount(count);
      setInstallments(nextDueDates.map((dueDate, idx) => ({
        id: Math.random().toString(36).substr(2, 9),
        amount_due: totalFee > 0 ? (idx === count - 1 ? baseAmount + remainder : baseAmount) : 0,
        due_date: dueDate,
        paidAmount: 0,
      })));
    }
  };

  const distributeEvenlyInEditMode = () => {
    if (installments.length === 0) return;
    const count = installments.length;
    const baseAmount = totalFee > 0 ? Math.floor(totalFee / count) : 0;
    const remainder = totalFee > 0 ? totalFee % count : 0;
    setInstallments(prev => prev.map((inst, idx) => ({
      ...inst,
      amount_due: totalFee > 0 ? (idx === count - 1 ? baseAmount + remainder : baseAmount) : 0,
    })));
  };

  const handleInstallmentChange = (id: string, field: 'amount_due' | 'due_date', value: any) => {
    setInstallments(prev => prev.map(inst =>
      inst.id === id ? { ...inst, [field]: field === 'amount_due' ? Number(value) : value } : inst
    ));
  };

  const handleComponentChange = (id: string, field: 'category_name' | 'amount' | 'entity_id', value: any) => {
    setFeeComponents(prev => prev.map(comp =>
      comp.id === id ? { ...comp, [field]: field === 'amount' ? Number(value) : value } : comp
    ));
  };

  const addFeeComponent = () => {
    setFeeComponents(prev => [
      ...prev,
      { id: Math.random().toString(36).substr(2, 9), category_name: '', amount: 0, entity_id: '' }
    ]);
  };

  const removeFeeComponent = (id: string) => {
    setFeeComponents(prev => prev.filter(comp => comp.id !== id));
  };

  const addManualInstallment = () => {
    const date = new Date(enrollmentDate);
    date.setMonth(date.getMonth() + installments.length);
    setInstallments(prev => [
      ...prev,
      { id: Math.random().toString(36).substr(2, 9), amount_due: 0, due_date: date.toISOString().split('T')[0], paidAmount: 0 }
    ]);
  };

  const removeInstallment = (id: string) => {
    setInstallments(prev => prev.filter(inst => inst.id !== id));
  };

  const currentTotal = installments.reduce((sum, inst) => sum + (Number(inst.amount_due) || 0), 0);
  const isBalanced = currentTotal === totalFee;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!isEditMode) {
      if (!admissionNumber.trim()) {
        setError('Admission number is required.');
        return;
      }

      const admExists = await api.checkAdmissionNumberExists(admissionNumber);
      if (admExists) {
        const msg = `Admission number "${admissionNumber.trim()}" is already in use.`;
        setAdmissionNumberError(msg);
        setError(msg);
        return;
      }
    }

    if (isResidential && isAc === null) {
      setError('Please select AC or Non-AC for residential students.');
      return;
    }

    if (discountAmount < 0) {
      setError('Concession / discount amount cannot be negative.');
      return;
    }

    if (discountAmount > grossFee) {
      setError(`Concession (₹${discountAmount.toLocaleString()}) cannot exceed Gross Fee (₹${grossFee.toLocaleString()}).`);
      return;
    }

    if (isEditMode && totalFee < totalPaid) {
      setError(
        `Net fee (₹${totalFee.toLocaleString()}) cannot be less than ₹${totalPaid.toLocaleString()} already paid. Void mistaken transactions first if needed.`
      );
      return;
    }

    if (!isBalanced) {
      setError(`Installment total (₹${currentTotal}) does not match Total Fee (₹${totalFee}).`);
      return;
    }

    if (installments.some(i => !i.due_date)) {
      setError('All installments must have a due date.');
      return;
    }

    if (feeComponents.some(c => !c.category_name.trim())) {
      setError('All fee components must have a category name.');
      return;
    }

    if (feeComponents.some(c => !c.entity_id)) {
      setError('All fee components must be assigned to an entity.');
      return;
    }

    for (const comp of feeComponents) {
      if (comp.paidAmount && comp.amount < comp.paidAmount) {
        setError(`Fee component "${comp.category_name}" cannot be less than ₹${comp.paidAmount.toLocaleString()} already paid.`);
        return;
      }
    }

    for (const inst of installments) {
      if (inst.paidAmount && inst.amount_due < inst.paidAmount) {
        setError(`Installment due on ${inst.due_date} cannot be less than ₹${inst.paidAmount.toLocaleString()} already paid.`);
        return;
      }
    }

    try {
      setIsSubmitting(true);
      if (isEditMode && editStudentId) {
        await api.updateStudentComplete(
          editStudentId,
          {
            batch_id: selectedBatch,
            name: name.trim(),
            contact_number: contactNumber.trim(),
            enrollment_date: enrollmentDate,
            admission_number: admissionNumber,
            is_residential: isResidential,
            is_ac: isResidential ? isAc : null
          },
          feeStructureId,
          totalFee,
          installments.map(({ dbId, amount_due, due_date }) => ({ dbId, amount_due, due_date })),
          feeComponents.map(({ dbId, category_name, amount, entity_id }) => ({ dbId, category_name, amount, entity_id })),
          { amount: Number(discountAmount) || 0, reason: discountReason }
        );
        if (remarkText.trim()) {
          await api.addStudentRemark(editStudentId, remarkText, remarkDate, user?.id);
        }
        toast.success('Student details updated successfully');
        navigate(`/students/${editStudentId}`);
      } else {
        const createdStudent = await api.onboardStudent(
          {
            batch_id: selectedBatch,
            name,
            contact_number: contactNumber,
            enrollment_date: enrollmentDate,
            admission_number: admissionNumber,
            is_residential: isResidential,
            is_ac: isResidential ? isAc : null
          },
          totalFee,
          installments,
          feeComponents,
          { amount: Number(discountAmount) || 0, reason: discountReason }
        );
        if (remarkText.trim() && createdStudent?.id) {
          await api.addStudentRemark(createdStudent.id, remarkText, remarkDate, user?.id);
        }
        navigate('/students');
      }
    } catch (err: any) {
      setError(err.message || (isEditMode ? 'Failed to update student.' : 'Failed to onboard student.'));
      setIsSubmitting(false);
    }
  };

  const availableBatches = isEditMode
    ? batches.filter(b => b.is_active !== false || b.id === selectedBatch)
    : batches;

  if (loadingInitial) {
    return <div className="py-12 text-center text-muted-foreground">Loading student details...</div>;
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-12">
      <header className="flex items-center gap-4">
        <Button variant="ghost" size="icon" asChild className="rounded-full">
          <Link to={isEditMode && editStudentId ? `/students/${editStudentId}` : '/students'}>
            <ArrowLeft size={24} />
          </Link>
        </Button>
        <div>
          <h1 className="text-3xl font-bold tracking-tight">
            {isEditMode ? 'Edit Student Details' : 'Onboard New Student'}
          </h1>
          <p className="text-muted-foreground mt-1">
            {isEditMode
              ? 'Update student details, fee breakdown, and installment schedule.'
              : 'Register a student and configure their fee structure.'}
          </p>
        </div>
      </header>

      {error && (
        <div className="bg-destructive/10 border border-destructive text-destructive px-4 py-3 rounded-md text-sm flex items-center gap-2">
          <AlertCircle size={16} />
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Student Details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <Label>Full Name</Label>
              <Input type="text" required value={name} onChange={e => setName(e.target.value)} placeholder="Student Name" />
            </div>
            <div className="space-y-2">
              <Label>Admission Number</Label>
              <Input
                type="text"
                required={!isEditMode}
                disabled={isEditMode}
                title={isEditMode ? 'Admission number cannot be changed' : undefined}
                value={admissionNumber}
                onChange={e => {
                  setAdmissionNumber(e.target.value);
                  if (admissionNumberError) setAdmissionNumberError('');
                }}
                onBlur={async () => {
                  if (isEditMode) return;
                  const trimmed = admissionNumber.trim();
                  if (!trimmed) return;
                  try {
                    const exists = await api.checkAdmissionNumberExists(trimmed);
                    setAdmissionNumberError(exists ? `Admission number "${trimmed}" is already in use.` : '');
                  } catch {
                    // Ignore transient lookup error on blur; submit will re-validate
                  }
                }}
                placeholder="e.g. ADM1234"
              />
              {admissionNumberError && (
                <p className="text-xs text-destructive">{admissionNumberError}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Contact Number</Label>
              <Input
                type="tel"
                required
                maxLength={10}
                pattern="[0-9]{10}"
                title="Please enter a valid 10-digit mobile number"
                value={contactNumber}
                onChange={e => setContactNumber(e.target.value.replace(/\D/g, ''))}
                placeholder="e.g. 9876543210"
              />
            </div>
            <div className="space-y-2">
              <Label>Batch / Class</Label>
              <select
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background disabled:cursor-not-allowed disabled:opacity-50"
                required
                value={selectedBatch}
                onChange={e => handleBatchChange(e.target.value)}
              >
                <option value="">Select Batch</option>
                {availableBatches.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.name}{b.is_active === false ? ' (Inactive)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label>Enrollment Date</Label>
              <Input type="date" required value={enrollmentDate} onChange={e => setEnrollmentDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Is Residential?</Label>
              <div className="flex gap-6 items-center h-10 px-2">
                <label className="flex items-center gap-2 cursor-pointer font-medium text-sm">
                  <input
                    type="radio"
                    name="residential"
                    className="w-4 h-4 text-primary focus:ring-primary"
                    checked={isResidential}
                    onChange={() => handleResidentialChange(true)}
                  /> Yes
                </label>
                <label className="flex items-center gap-2 cursor-pointer font-medium text-sm">
                  <input
                    type="radio"
                    name="residential"
                    className="w-4 h-4 text-primary focus:ring-primary"
                    checked={!isResidential}
                    onChange={() => handleResidentialChange(false)}
                  /> No
                </label>
              </div>
            </div>
            {isResidential && (
              <div className="space-y-2 md:col-span-2">
                <Label>Room Type</Label>
                <div className="flex gap-6 items-center h-10 px-2">
                  <label className="flex items-center gap-2 cursor-pointer font-medium text-sm">
                    <input
                      type="radio"
                      name="roomType"
                      required={isResidential}
                      className="w-4 h-4 text-primary focus:ring-primary"
                      checked={isAc === true}
                      onChange={() => setIsAc(true)}
                    /> AC
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-medium text-sm">
                    <input
                      type="radio"
                      name="roomType"
                      required={isResidential}
                      className="w-4 h-4 text-primary focus:ring-primary"
                      checked={isAc === false}
                      onChange={() => setIsAc(false)}
                    /> Non-AC
                  </label>
                </div>
              </div>
            )}
            <div className="space-y-2 md:col-span-2 pt-2 border-t border-border">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <Label className="flex items-center gap-1.5">
                  <MessageSquarePlus size={15} className="text-primary" />
                  {isEditMode ? 'Add Remark / Note (Optional)' : 'Remarks / Notes (Optional)'}
                </Label>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Remark Date:</span>
                  <Input
                    type="date"
                    value={remarkDate}
                    onChange={e => setRemarkDate(e.target.value)}
                    className="h-8 w-40 text-xs"
                  />
                </div>
              </div>
              <textarea
                rows={3}
                value={remarkText}
                onChange={e => setRemarkText(e.target.value)}
                placeholder="e.g. Manager approved ₹10,000 discount after speaking with parent regarding..."
                className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              />
              {isEditMode && existingRemarks.length > 0 && (
                <div className="mt-3 space-y-2 pt-2">
                  <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                    Previous Remarks ({existingRemarks.length})
                  </div>
                  <div className="max-h-44 overflow-y-auto space-y-2 pr-1">
                    {existingRemarks.map(item => (
                      <div key={item.id} className="p-2.5 rounded-md border border-border bg-muted/20 text-xs space-y-1">
                        <div className="flex items-center justify-between text-muted-foreground">
                          <span className="font-semibold text-foreground">
                            {new Date(item.remark_date + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                          </span>
                          {item.profiles?.name && (
                            <span className="capitalize">
                              {item.profiles.name} ({item.profiles.role})
                            </span>
                          )}
                        </div>
                        <p className="whitespace-pre-wrap text-foreground/90">{item.remark}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Fee Configuration</CardTitle>
            <CardDescription>Define the fee breakdown and configure installments.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-8">
            {isEditMode && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-lg border border-border bg-muted/20">
                  <div>
                    <div className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Net Total Fee</div>
                    <div className="text-lg font-bold">₹{totalFee.toLocaleString()}</div>
                  </div>
                  <div>
                    <div className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Already Paid</div>
                    <div className="text-lg font-bold text-green-600 dark:text-green-400">₹{totalPaid.toLocaleString()}</div>
                  </div>
                  <div>
                    <div className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Remaining Balance</div>
                    <div className="text-lg font-bold text-primary">₹{Math.max(0, totalFee - totalPaid).toLocaleString()}</div>
                  </div>
                </div>

                {totalPaid > 0 && (
                  <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs">
                    <Lock size={15} className="shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">Payments recorded:</span> Paid fee components and installments cannot be deleted or reduced below their paid amount. To reverse an incorrect payment, void the receipt in{' '}
                      <Link to="/transactions" className="underline font-semibold hover:opacity-80">
                        Transactions
                      </Link>{' '}
                      first.
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Fee Breakdown */}
            <div className="space-y-4">
              <h3 className="text-lg font-semibold border-b border-border pb-2">Fee Breakdown</h3>
              <div className="space-y-3">
                {feeComponents.map((comp) => {
                  const hasPayments = (comp.paidAmount || 0) > 0;
                  return (
                    <div key={comp.id} className="flex gap-4 items-end">
                      <div className="space-y-2 flex-[2]">
                        <div className="flex items-center justify-between">
                          <Label>Category Name</Label>
                          {hasPayments && (
                            <span className="text-[11px] font-medium text-green-600 dark:text-green-400">
                              Paid: ₹{comp.paidAmount?.toLocaleString()}
                            </span>
                          )}
                        </div>
                        <Input
                          type="text"
                          required
                          value={comp.category_name}
                          onChange={e => handleComponentChange(comp.id, 'category_name', e.target.value)}
                          placeholder="e.g. Tuition Fee"
                        />
                      </div>
                      <div className="space-y-2 flex-[2]">
                        <Label>Entity</Label>
                        <select
                          className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                          required
                          value={comp.entity_id}
                          onChange={e => handleComponentChange(comp.id, 'entity_id', e.target.value)}
                        >
                          <option value="">Select Entity</option>
                          {entities.map(ent => (
                            <option key={ent.id} value={ent.id}>{ent.name}</option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-2 flex-1">
                        <Label>Amount (₹)</Label>
                        <Input
                          type="number"
                          min={comp.paidAmount || 0}
                          required
                          value={comp.amount === 0 ? '' : comp.amount}
                          onChange={e => handleComponentChange(comp.id, 'amount', e.target.value)}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        disabled={hasPayments}
                        title={hasPayments ? 'Cannot remove a component with recorded payments' : 'Remove component'}
                        onClick={() => removeFeeComponent(comp.id)}
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive shrink-0 border-destructive/20 disabled:opacity-40"
                      >
                        <Trash2 size={18} />
                      </Button>
                    </div>
                  );
                })}
              </div>

              <Button type="button" variant="outline" className="w-full border-dashed" onClick={addFeeComponent}>
                <Plus size={16} className="mr-2" /> Add Fee Component
              </Button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div className="space-y-2">
                  <Label>Concession / Discount (₹)</Label>
                  <Input
                    type="number"
                    min={0}
                    max={Math.max(0, grossFee - totalPaid)}
                    value={discountAmount === 0 ? '' : discountAmount}
                    onChange={e => setDiscountAmount(Math.max(0, Number(e.target.value) || 0))}
                    placeholder="0"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Concession Reason (Optional)</Label>
                  <Input
                    type="text"
                    value={discountReason}
                    onChange={e => setDiscountReason(e.target.value)}
                    placeholder="e.g. Merit scholarship, Sibling discount"
                  />
                </div>
              </div>

              <div className="p-4 bg-muted/30 rounded-lg border border-border mt-4 space-y-2">
                {discountAmount > 0 && (
                  <>
                    <div className="flex justify-between items-center text-sm text-muted-foreground">
                      <span>Gross Fee (Components):</span>
                      <span>₹{grossFee.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between items-center text-sm text-amber-600 dark:text-amber-400">
                      <span>Concession / Discount{discountReason ? ` (${discountReason})` : ''}:</span>
                      <span>-₹{discountAmount.toLocaleString()}</span>
                    </div>
                  </>
                )}
                <div className="flex justify-between items-center">
                  <span className="text-lg font-bold">
                    {discountAmount > 0 ? 'Net Payable Fee:' : 'Total Calculated Fee:'}
                  </span>
                  <span className="text-xl font-black text-primary">₹{totalFee.toLocaleString()}</span>
                </div>
              </div>
            </div>

            {/* Installments */}
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4 border-b border-border pb-2">
                <h3 className="text-lg font-semibold">Installment Planner</h3>
                <div className="flex flex-wrap items-center gap-2">
                  {isEditMode && installments.length > 0 && (
                    <Button type="button" variant="outline" size="sm" onClick={distributeEvenlyInEditMode}>
                      Distribute Evenly
                    </Button>
                  )}
                  {lockBatchSchedule ? (
                    <span className="text-xs font-semibold bg-primary/10 text-primary px-3 py-1 rounded-full">
                      Batch Schedule: {batchDueDates.length} {batchDueDates.length === 1 ? 'Installment' : 'Installments'} (Due dates locked)
                    </span>
                  ) : !isEditMode ? (
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-muted-foreground font-medium">Auto-Split:</span>
                      <select
                        value={splitCount}
                        onChange={e => setSplitCount(Number(e.target.value))}
                        className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                      >
                        <option value="1">Lump Sum (1)</option>
                        <option value="2">2 Terms</option>
                        <option value="3">3 Terms</option>
                        <option value="4">4 Terms</option>
                      </select>
                    </div>
                  ) : null}
                </div>
              </div>

              {installments.length > 0 && (
                <div className="space-y-3 mt-4">
                  {installments.map((inst, index) => {
                    const hasPayments = (inst.paidAmount || 0) > 0;
                    return (
                      <div key={inst.id} className="flex gap-4 items-end">
                        <div className="space-y-2 flex-1">
                          <div className="flex items-center justify-between">
                            <Label>Term {index + 1} Amount (₹)</Label>
                            {hasPayments && (
                              <span className="text-[11px] font-medium text-green-600 dark:text-green-400">
                                Paid: ₹{inst.paidAmount?.toLocaleString()}
                              </span>
                            )}
                          </div>
                          <Input
                            type="number"
                            min={inst.paidAmount || 0}
                            required
                            value={inst.amount_due === 0 ? '' : inst.amount_due}
                            onChange={e => handleInstallmentChange(inst.id, 'amount_due', e.target.value)}
                          />
                        </div>
                        <div className="space-y-2 flex-1">
                          <Label>Due Date</Label>
                          <Input
                            type="date"
                            required
                            disabled={lockBatchSchedule}
                            title={lockBatchSchedule ? 'Due date is set by the selected batch' : undefined}
                            value={inst.due_date}
                            onChange={e => handleInstallmentChange(inst.id, 'due_date', e.target.value)}
                          />
                        </div>
                        {!lockBatchSchedule && (
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            disabled={hasPayments}
                            title={hasPayments ? 'Cannot remove an installment with recorded payments' : 'Remove installment'}
                            onClick={() => removeInstallment(inst.id)}
                            className="text-destructive hover:bg-destructive/10 hover:text-destructive shrink-0 border-destructive/20 disabled:opacity-40"
                          >
                            <Trash2 size={18} />
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {!lockBatchSchedule && (
                <Button type="button" variant="outline" className="w-full border-dashed mt-4" onClick={addManualInstallment}>
                  <Plus size={16} className="mr-2" /> Add Custom Installment
                </Button>
              )}

              <div className={`mt-6 p-4 rounded-lg flex flex-col sm:flex-row justify-between items-center border ${isBalanced ? 'bg-green-500/10 border-green-500/20' : 'bg-destructive/10 border-destructive/20'}`}>
                <div className={`font-semibold flex items-center gap-2 ${isBalanced ? 'text-green-600 dark:text-green-500' : 'text-destructive'}`}>
                  {isBalanced ? <CheckCircle2 size={20} /> : <AlertCircle size={20} />}
                  {isBalanced ? 'Installments match Total Fee' : 'Installments do not match Total Fee'}
                </div>
                <div className="text-right mt-2 sm:mt-0">
                  <div className="text-sm font-medium text-muted-foreground">Allocated: ₹{currentTotal.toLocaleString()}</div>
                  <div className="text-sm font-medium text-muted-foreground">Total Fee: ₹{totalFee.toLocaleString()}</div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="flex justify-end gap-4">
          <Button type="button" variant="outline" asChild>
            <Link to={isEditMode && editStudentId ? `/students/${editStudentId}` : '/students'}>Cancel</Link>
          </Button>
          <Button type="submit" disabled={isSubmitting || !isBalanced} className="min-w-[150px]">
            {isSubmitting
              ? (isEditMode ? 'Saving...' : 'Onboarding...')
              : (isEditMode ? 'Save Changes' : 'Onboard Student')}
          </Button>
        </div>
      </form>
    </div>
  );
};
