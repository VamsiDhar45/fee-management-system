import React, { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import toast from 'react-hot-toast';
import { Modal } from './Modal';
import { api } from '../api';
import type { Batch } from '../api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

const batchSchema = z.object({
  name: z.string().min(2, "Batch name must be at least 2 characters"),
  is_active: z.boolean(),
  installment_count: z.number().int().min(1, "At least 1 installment is required").max(24, "Maximum 24 installments"),
  installment_due_dates: z.array(z.string().min(1, "Due date is required"))
}).refine(
  (data) => data.installment_due_dates.length === data.installment_count,
  { message: "Please provide a due date for every installment", path: ["installment_due_dates"] }
);

type BatchFormValues = z.infer<typeof batchSchema>;

interface AddBatchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  initialData?: Batch | null;
}

const buildDefaultDueDates = (count: number, existing: string[] = []): string[] => {
  const result: string[] = [];
  for (let i = 0; i < count; i++) {
    if (existing[i]) {
      result.push(existing[i]);
    } else {
      const base = i > 0 && result[i - 1] ? new Date(result[i - 1]) : new Date();
      if (i > 0) {
        base.setMonth(base.getMonth() + 1);
      }
      result.push(base.toISOString().split('T')[0]);
    }
  }
  return result;
};

export const AddBatchModal: React.FC<AddBatchModalProps> = ({ isOpen, onClose, onSuccess, initialData }) => {
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { register, handleSubmit, reset, watch, setValue, formState: { errors } } = useForm<BatchFormValues>({
    resolver: zodResolver(batchSchema),
    defaultValues: {
      name: '',
      is_active: true,
      installment_count: 1,
      installment_due_dates: buildDefaultDueDates(1)
    }
  });

  const installmentCount = watch('installment_count');
  const dueDates = watch('installment_due_dates') || [];
  const isActive = watch('is_active');

  useEffect(() => {
    if (isOpen) {
      if (initialData) {
        const existingDates = Array.isArray(initialData.installment_due_dates)
          ? initialData.installment_due_dates
          : [];
        const count = initialData.installment_count || existingDates.length || 1;
        reset({
          name: initialData.name,
          is_active: initialData.is_active ?? true,
          installment_count: count,
          installment_due_dates: buildDefaultDueDates(count, existingDates)
        });
      } else {
        reset({
          name: '',
          is_active: true,
          installment_count: 1,
          installment_due_dates: buildDefaultDueDates(1)
        });
      }
    }
  }, [isOpen, initialData, reset]);

  const handleInstallmentCountChange = (newCountRaw: string) => {
    const parsed = parseInt(newCountRaw, 10);
    const count = Number.isNaN(parsed) ? 1 : Math.min(24, Math.max(1, parsed));
    setValue('installment_count', count, { shouldValidate: true });
    setValue('installment_due_dates', buildDefaultDueDates(count, dueDates), { shouldValidate: true });
  };

  const handleDueDateChange = (index: number, value: string) => {
    const updated = [...dueDates];
    updated[index] = value;
    setValue('installment_due_dates', updated, { shouldValidate: true });
  };

  const onSubmit = async (data: BatchFormValues) => {
    setIsSubmitting(true);
    try {
      const payload = {
        name: data.name.trim(),
        is_active: data.is_active,
        installment_count: data.installment_count,
        installment_due_dates: data.installment_due_dates
      };

      if (initialData) {
        await api.updateBatch(initialData.id, payload);
        toast.success('Batch updated successfully');
      } else {
        await api.createBatch(payload);
        toast.success('Batch created successfully');
      }
      onSuccess();
      onClose();
    } catch (error: any) {
      console.error('Error saving batch:', error);
      toast.error(error.message || 'Failed to save batch.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={() => { reset(); onClose(); }} title={initialData ? "Edit Batch" : "Add New Batch"}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div className="space-y-2">
          <Label>Batch Name (e.g. Class 10A)</Label>
          <Input
            type="text"
            {...register("name")}
            placeholder="Enter batch name"
          />
          {errors.name && <span className="text-destructive text-xs">{errors.name.message}</span>}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
          <div className="space-y-2">
            <Label>Number of Installments</Label>
            <Input
              type="number"
              min={1}
              max={24}
              value={installmentCount}
              onChange={(e) => handleInstallmentCountChange(e.target.value)}
            />
            {errors.installment_count && (
              <span className="text-destructive text-xs">{errors.installment_count.message}</span>
            )}
          </div>

          <div className="flex items-center gap-2 h-10">
            <input
              id="batch-is-active"
              type="checkbox"
              className="h-4 w-4 rounded border-input text-primary focus:ring-primary"
              checked={isActive}
              onChange={(e) => setValue('is_active', e.target.checked)}
            />
            <Label htmlFor="batch-is-active" className="cursor-pointer">
              Active (visible in student onboarding)
            </Label>
          </div>
        </div>

        <div className="space-y-2">
          <Label>Installment Due Dates</Label>
          <p className="text-xs text-muted-foreground">
            These due dates will auto-populate when onboarding any student into this batch.
          </p>
          <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
            {Array.from({ length: installmentCount }).map((_, idx) => (
              <div key={idx} className="flex items-center gap-3">
                <span className="text-xs font-medium text-muted-foreground w-24 shrink-0">
                  Installment {idx + 1}
                </span>
                <Input
                  type="date"
                  required
                  value={dueDates[idx] || ''}
                  onChange={(e) => handleDueDateChange(idx, e.target.value)}
                />
              </div>
            ))}
          </div>
          {errors.installment_due_dates && (
            <span className="text-destructive text-xs">
              {errors.installment_due_dates.message || "All installment due dates are required"}
            </span>
          )}
        </div>

        <div className="flex justify-end gap-3 pt-4 mt-6 border-t border-border">
          <Button type="button" variant="outline" onClick={() => { reset(); onClose(); }} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Saving...' : initialData ? 'Update Batch' : 'Create Batch'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
