export const mediaPriorities = [
  { value: 1, label: '1 · Critical' },
  { value: 2, label: '2 · High' },
  { value: 3, label: '3 · Normal' },
  { value: 4, label: '4 · Low' },
  { value: 0, label: 'Unset' },
] as const;

export function priorityLabel(value: number | null | undefined): string {
  return mediaPriorities.find(option => option.value === value)?.label ?? 'Unset';
}
