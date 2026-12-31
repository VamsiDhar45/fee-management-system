import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { Entity } from '../api';
import {
  AlertCircle,
  Phone,
  ArrowRight,
  CheckCircle2,
  IndianRupee,
  Users,
  Clock,
  Filter,
  Download,
  Building,
  Layers,
  RotateCcw,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';

interface PendingComponent {
  id: string;
  category_name: string;
  entity_id: string;
  entity_name: string;
  amount: number;
  paid: number;
  pending: number;
}

interface PendingInstallment {
  id: string;
  due_date: string;
  status: string;
  amount_due: number;
  paid: number;
  pending: number;
}

interface StudentFeeRecord {
  feeStructureId: string;
  totalAmount: number;
  discountAmount: number;
  totalPaid: number;
  netPending: number;
  student: {
    id: string;
    name: string;
    admission_number: string;
    contact_number: string;
    batch_name: string;
  };
  components: PendingComponent[];
  installments: PendingInstallment[];
}

export const DefaultersList: React.FC = () => {
  const [records, setRecords] = useState<StudentFeeRecord[]>([]);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [loading, setLoading] = useState(true);

  // Filter Criteria
  const [entityId, setEntityId] = useState<string>('all');
  const [componentCategory, setComponentCategory] = useState<string>('all');
  const [pendingScope, setPendingScope] = useState<'all' | 'overdue' | 'upcoming'>('all');
  const [pendingBefore, setPendingBefore] = useState<string>('');
  const [minPending, setMinPending] = useState<string>('');

  const today = useMemo(() => new Date().toISOString().split('T')[0], []);

  useEffect(() => {
    Promise.all([api.getPendingFeesReport(), api.getEntities()])
      .then(([reportData, entityList]) => {
        setRecords(reportData as StudentFeeRecord[]);
        setEntities(entityList);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  const componentOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const rec of records) {
      for (const comp of rec.components) {
        const key = comp.category_name.trim().toLowerCase();
        if (key && !map.has(key)) {
          map.set(key, comp.category_name.trim());
        }
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [records]);

  const hasComponentOrEntityFilter = entityId !== 'all' || componentCategory !== 'all';

  const { rows, overview } = useMemo(() => {
    const minVal = minPending ? Number(minPending) : 0;

    const matchedRows: Array<{
      rowKey: string;
      student: StudentFeeRecord['student'];
      installment: PendingInstallment;
      matchingComponents: PendingComponent[];
      matchingComponentPending: number;
      isOverdue: boolean;
      daysDiff: number;
    }> = [];

    const entityTotals = new Map<string, { id: string; name: string; pending: number; students: Set<string> }>();
    const componentTotals = new Map<string, { key: string; name: string; pending: number; students: Set<string> }>();

    let totalInstallmentPending = 0;
    let totalOverduePending = 0;
    let totalMatchingComponentPending = 0;
    const uniqueStudentIds = new Set<string>();

    const todayDate = new Date(today + 'T00:00:00').getTime();

    for (const rec of records) {
      if (rec.netPending <= 0 || rec.installments.length === 0) continue;

      const matchingComponents = rec.components.filter((c) => {
        if (entityId !== 'all' && c.entity_id !== entityId) return false;
        if (componentCategory !== 'all' && c.category_name.trim().toLowerCase() !== componentCategory) return false;
        return c.pending > 0;
      });

      if (hasComponentOrEntityFilter && matchingComponents.length === 0) {
        continue;
      }

      const matchingInstallments = rec.installments.filter((inst) => {
        if (pendingScope === 'overdue' && !(inst.due_date < today)) return false;
        if (pendingScope === 'upcoming' && !(inst.due_date >= today)) return false;
        if (pendingBefore && !(inst.due_date <= pendingBefore)) return false;
        if (!hasComponentOrEntityFilter && minVal > 0 && inst.pending < minVal) return false;
        return true;
      });

      if (matchingInstallments.length === 0) continue;

      const matchingCompPending = matchingComponents.reduce((sum, c) => sum + c.pending, 0);
      if (hasComponentOrEntityFilter && minVal > 0 && matchingCompPending < minVal) {
        continue;
      }

      uniqueStudentIds.add(rec.student.id);
      totalMatchingComponentPending += matchingCompPending;

      // Aggregate overview breakdown once per student (no double-counting across installments)
      for (const comp of matchingComponents) {
        const eKey = comp.entity_id || 'unassigned';
        if (!entityTotals.has(eKey)) {
          entityTotals.set(eKey, {
            id: eKey,
            name: comp.entity_name,
            pending: 0,
            students: new Set(),
          });
        }
        const eEntry = entityTotals.get(eKey)!;
        eEntry.pending += comp.pending;
        eEntry.students.add(rec.student.id);

        const cKey = comp.category_name.trim().toLowerCase();
        if (!componentTotals.has(cKey)) {
          componentTotals.set(cKey, {
            key: cKey,
            name: comp.category_name.trim(),
            pending: 0,
            students: new Set(),
          });
        }
        const cEntry = componentTotals.get(cKey)!;
        cEntry.pending += comp.pending;
        cEntry.students.add(rec.student.id);
      }

      for (const inst of matchingInstallments) {
        const dueTime = new Date(inst.due_date + 'T00:00:00').getTime();
        const daysDiff = Math.round((todayDate - dueTime) / (1000 * 3600 * 24));
        const isOverdue = inst.due_date < today;

        totalInstallmentPending += inst.pending;
        if (isOverdue) {
          totalOverduePending += inst.pending;
        }

        matchedRows.push({
          rowKey: `${rec.student.id}-${inst.id}`,
          student: rec.student,
          installment: inst,
          matchingComponents,
          matchingComponentPending: matchingCompPending,
          isOverdue,
          daysDiff,
        });
      }
    }

    matchedRows.sort((a, b) => a.installment.due_date.localeCompare(b.installment.due_date));

    return {
      rows: matchedRows,
      overview: {
        totalInstallmentPending,
        totalOverduePending,
        totalMatchingComponentPending,
        uniqueStudents: uniqueStudentIds.size,
        installmentCount: matchedRows.length,
        byEntity: Array.from(entityTotals.values()).sort((a, b) => b.pending - a.pending),
        byComponent: Array.from(componentTotals.values()).sort((a, b) => b.pending - a.pending),
      },
    };
  }, [records, entityId, componentCategory, pendingScope, pendingBefore, minPending, today, hasComponentOrEntityFilter]);

  const resetFilters = () => {
    setEntityId('all');
    setComponentCategory('all');
    setPendingScope('all');
    setPendingBefore('');
    setMinPending('');
  };

  const applyEndOfMonth = () => {
    const now = new Date();
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    setPendingScope('all');
    setPendingBefore(endOfMonth.toISOString().split('T')[0]);
  };

  const applyOverdueOnly = () => {
    setPendingScope('overdue');
    setPendingBefore('');
  };

  const exportToCSV = () => {
    if (rows.length === 0) return;

    const headers = [
      'Student Name',
      'Admission No',
      'Contact Number',
      'Batch',
      'Entities & Pending Components',
      'Component Pending Total',
      'Installment Due Date',
      'Installment Amount',
      'Installment Paid',
      'Installment Pending',
      'Status',
    ];

    const csvContent = [
      headers.join(','),
      ...rows.map((r) => {
        const compSummary = r.matchingComponents
          .map((c) => `${c.category_name} (${c.entity_name}): ₹${c.pending}`)
          .join(' | ');
        const statusText = r.isOverdue
          ? `Overdue (${r.daysDiff} days)`
          : r.daysDiff === 0
            ? 'Due Today'
            : `Upcoming (${Math.abs(r.daysDiff)} days)`;

        return [
          `"${r.student.name}"`,
          `"${r.student.admission_number || ''}"`,
          `"${r.student.contact_number || ''}"`,
          `"${r.student.batch_name || ''}"`,
          `"${compSummary}"`,
          r.matchingComponentPending,
          `"${r.installment.due_date}"`,
          r.installment.amount_due,
          r.installment.paid,
          r.installment.pending,
          `"${statusText}"`,
        ].join(',');
      }),
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `pending_fees_report_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 pb-10">
      <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2">
            <AlertCircle className="text-destructive h-8 w-8" />
            Defaulters & Pending Fees Report
          </h1>
          <p className="text-muted-foreground mt-1">
            Overview of overdue and upcoming pending fees filtered by entity, fee component, amount, and due date.
          </p>
        </div>
        <Button onClick={exportToCSV} disabled={rows.length === 0} className="gap-2">
          <Download size={16} /> Export Report CSV
        </Button>
      </header>

      {/* Report Criteria / Filters */}
      <Card>
        <CardHeader className="pb-4 border-b border-border bg-muted/20">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Filter size={16} className="text-primary" />
                Report Criteria
              </CardTitle>
              <CardDescription>Filter pending fees by entity, fee component, status, minimum pending, and due date.</CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={applyOverdueOnly} className="text-xs h-8">
                Overdue Only
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={applyEndOfMonth} className="text-xs h-8">
                Due This Month
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={resetFilters} className="text-xs h-8 gap-1 text-muted-foreground">
                <RotateCcw size={13} /> Reset
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Entity</Label>
              <select
                value={entityId}
                onChange={(e) => setEntityId(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background"
              >
                <option value="all">All Entities</option>
                {entities.map((ent) => (
                  <option key={ent.id} value={ent.id}>{ent.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Fee Component</Label>
              <select
                value={componentCategory}
                onChange={(e) => setComponentCategory(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background"
              >
                <option value="all">All Fee Components</option>
                {componentOptions.map(([key, label]) => (
                  <option key={key} value={key}>{label}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Pending Status</Label>
              <select
                value={pendingScope}
                onChange={(e) => setPendingScope(e.target.value as 'all' | 'overdue' | 'upcoming')}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background"
              >
                <option value="all">All Pending Fees</option>
                <option value="overdue">Overdue Only (Past Due)</option>
                <option value="upcoming">Upcoming Only</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Pending Before (Due Date)</Label>
              <Input
                type="date"
                value={pendingBefore}
                onChange={(e) => setPendingBefore(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Min Pending Fee (₹)</Label>
              <Input
                type="number"
                min={0}
                value={minPending}
                onChange={(e) => setMinPending(e.target.value)}
                placeholder="e.g. 5000"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Summary Overview Cards */}
      {!loading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="bg-primary/5 border-primary/20 shadow-sm">
            <CardContent className="p-5">
              <div className="flex justify-between items-start">
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1">
                    {hasComponentOrEntityFilter ? 'Matching Component Pending' : 'Total Pending (Filtered)'}
                  </p>
                  <h3 className="text-2xl font-bold text-primary">
                    ₹{(hasComponentOrEntityFilter
                      ? overview.totalMatchingComponentPending
                      : overview.totalInstallmentPending
                    ).toLocaleString()}
                  </h3>
                  {hasComponentOrEntityFilter && (
                    <p className="text-[11px] text-muted-foreground mt-1">
                      Installments due: ₹{overview.totalInstallmentPending.toLocaleString()}
                    </p>
                  )}
                </div>
                <div className="p-2 bg-primary/10 rounded-full text-primary">
                  <IndianRupee size={18} />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-destructive/10 border-destructive/20 shadow-sm">
            <CardContent className="p-5">
              <div className="flex justify-between items-start">
                <div>
                  <p className="text-xs font-medium text-destructive uppercase tracking-wider mb-1">
                    Overdue (Past Due)
                  </p>
                  <h3 className="text-2xl font-bold text-destructive">
                    ₹{overview.totalOverduePending.toLocaleString()}
                  </h3>
                </div>
                <div className="p-2 bg-destructive/20 rounded-full text-destructive">
                  <AlertCircle size={18} />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-sm">
            <CardContent className="p-5">
              <div className="flex justify-between items-start">
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1">
                    Students Pending
                  </p>
                  <h3 className="text-2xl font-bold">{overview.uniqueStudents}</h3>
                </div>
                <div className="p-2 bg-primary/10 rounded-full text-primary">
                  <Users size={18} />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-sm">
            <CardContent className="p-5">
              <div className="flex justify-between items-start">
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1">
                    Pending Installments
                  </p>
                  <h3 className="text-2xl font-bold">{overview.installmentCount}</h3>
                </div>
                <div className="p-2 bg-amber-500/10 rounded-full text-amber-500">
                  <Clock size={18} />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Overview Breakdown by Entity & Fee Component */}
      {!loading && rows.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="shadow-sm">
            <CardHeader className="pb-3 border-b border-border">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Building size={15} className="text-primary" />
                Pending Overview by Entity
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3 space-y-2">
              {overview.byEntity.map((ent) => {
                const isSelected = entityId === ent.id;
                return (
                  <button
                    key={ent.id}
                    type="button"
                    onClick={() => setEntityId(isSelected ? 'all' : ent.id)}
                    className={`w-full flex items-center justify-between p-2.5 rounded-md text-left text-sm transition-colors border ${
                      isSelected
                        ? 'bg-primary/10 border-primary/40'
                        : 'hover:bg-muted/40 border-transparent'
                    }`}
                  >
                    <div>
                      <div className="font-medium">{ent.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {ent.students.size} {ent.students.size === 1 ? 'student' : 'students'}
                      </div>
                    </div>
                    <div className="font-bold text-primary">₹{ent.pending.toLocaleString()}</div>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          <Card className="shadow-sm">
            <CardHeader className="pb-3 border-b border-border">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Layers size={15} className="text-primary" />
                Pending Overview by Fee Component
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3 space-y-2">
              {overview.byComponent.map((comp) => {
                const isSelected = componentCategory === comp.key;
                return (
                  <button
                    key={comp.key}
                    type="button"
                    onClick={() => setComponentCategory(isSelected ? 'all' : comp.key)}
                    className={`w-full flex items-center justify-between p-2.5 rounded-md text-left text-sm transition-colors border ${
                      isSelected
                        ? 'bg-primary/10 border-primary/40'
                        : 'hover:bg-muted/40 border-transparent'
                    }`}
                  >
                    <div>
                      <div className="font-medium">{comp.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {comp.students.size} {comp.students.size === 1 ? 'student' : 'students'}
                      </div>
                    </div>
                    <div className="font-bold text-primary">₹{comp.pending.toLocaleString()}</div>
                  </button>
                );
              })}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Pending Fees Report Table */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-12 text-center text-muted-foreground">Loading pending fee records...</div>
          ) : rows.length === 0 ? (
            <div className="p-12 text-center flex flex-col items-center">
              <CheckCircle2 className="h-16 w-16 text-green-500 mb-4 opacity-80" />
              <h3 className="text-xl font-semibold mb-2">All Clear!</h3>
              <p className="text-muted-foreground">
                No pending fees match the selected criteria.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-muted-foreground uppercase bg-muted/50 border-b border-border">
                  <tr>
                    <th className="px-6 py-4 font-medium">Student Info</th>
                    <th className="px-6 py-4 font-medium">Contact</th>
                    <th className="px-6 py-4 font-medium">Entity & Fee Component</th>
                    <th className="px-6 py-4 font-medium">Installment Detail</th>
                    <th className="px-6 py-4 font-medium">Pending Amount</th>
                    <th className="px-6 py-4 font-medium">Due Date</th>
                    <th className="px-6 py-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((r) => (
                    <tr key={r.rowKey} className="hover:bg-muted/30 transition-colors">
                      <td className="px-6 py-4">
                        <Link to={`/students/${r.student.id}`} className="font-semibold text-primary hover:underline block">
                          {r.student.name}
                        </Link>
                        <div className="text-xs text-muted-foreground mt-1">
                          {r.student.admission_number ? `${r.student.admission_number} • ` : ''}
                          {r.student.batch_name || '-'}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        {r.student.contact_number ? (
                          <a
                            href={`tel:${r.student.contact_number}`}
                            className="flex items-center gap-1.5 text-foreground hover:text-primary transition-colors"
                          >
                            <Phone size={14} className="text-muted-foreground" /> {r.student.contact_number}
                          </a>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <div className="space-y-1">
                          {r.matchingComponents.map((comp) => (
                            <div key={comp.id} className="text-xs flex items-center justify-between gap-3">
                              <span className="text-muted-foreground">
                                <span className="font-medium text-foreground">{comp.category_name}</span> ({comp.entity_name})
                              </span>
                              <span className="font-semibold">₹{comp.pending.toLocaleString()}</span>
                            </div>
                          ))}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="text-sm font-medium">₹{r.installment.amount_due.toLocaleString()}</div>
                        {r.installment.paid > 0 && (
                          <div className="text-xs text-green-600 dark:text-green-500 mt-1">
                            Paid: ₹{r.installment.paid.toLocaleString()}
                          </div>
                        )}
                      </td>
                      <td className={`px-6 py-4 font-bold text-base ${r.isOverdue ? 'text-destructive' : 'text-amber-600 dark:text-amber-400'}`}>
                        ₹{r.installment.pending.toLocaleString()}
                      </td>
                      <td className="px-6 py-4">
                        <div className="font-medium">
                          {new Date(r.installment.due_date + 'T00:00:00').toLocaleDateString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </div>
                        {r.isOverdue ? (
                          <div className="text-xs font-semibold bg-destructive/10 text-destructive inline-block px-2 py-0.5 rounded-full mt-1">
                            {r.daysDiff} {r.daysDiff === 1 ? 'day' : 'days'} overdue
                          </div>
                        ) : r.daysDiff === 0 ? (
                          <div className="text-xs font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 inline-block px-2 py-0.5 rounded-full mt-1">
                            Due today
                          </div>
                        ) : (
                          <div className="text-xs font-semibold bg-secondary text-secondary-foreground inline-block px-2 py-0.5 rounded-full mt-1">
                            In {Math.abs(r.daysDiff)} {Math.abs(r.daysDiff) === 1 ? 'day' : 'days'}
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4 text-right">
                        <Link to={`/students/${r.student.id}`}>
                          <Button variant="outline" size="sm" className="gap-2 w-full sm:w-auto justify-center">
                            Collect <ArrowRight size={14} />
                          </Button>
                        </Link>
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
  );
};
