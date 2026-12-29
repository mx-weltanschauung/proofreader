export type StaffCount = 'suggestions' | 'comments' | 'feedback';

type StaffLink = {
  to: string;
  label: string;
  count?: StaffCount;
  adminOnly?: boolean;
};

type StaffGroup = {
  id: string;
  title: string;
  adminOnly?: boolean;
  links: StaffLink[];
};

export const STAFF_GROUPS: StaffGroup[] = [
  {
    id: 'frequent',
    title: 'staff.frequent',
    links: [
      { to: '/suggestions/queue', label: 'nav.suggestions', count: 'suggestions' },
      { to: '/admin/readers', label: 'nav.readers', adminOnly: true },
      { to: '/admin/stats', label: 'nav.statistics', adminOnly: true },
    ],
  },
  {
    id: 'work',
    title: 'staff.work',
    links: [
      { to: '/documents/review', label: 'staff.articleReview' },
      { to: '/collection-programs/review', label: 'staff.programReview' },
      { to: '/help-requests/review', label: 'staff.requestReview' },
      { to: '/reader-comments/review', label: 'staff.comments', count: 'comments' },
      { to: '/admin/audio', label: 'staff.audio' },
    ],
  },
  {
    id: 'management',
    title: 'staff.management',
    adminOnly: true,
    links: [
      { to: '/admin/users', label: 'staff.users' },
      { to: '/admin/feedback', label: 'staff.feedback', count: 'feedback' },
      { to: '/admin/compositions', label: 'staff.compositions' },
      { to: '/admin/closures', label: 'staff.closures' },
      { to: '/admin/cache', label: 'staff.cache' },
      { to: '/admin/settings', label: 'staff.settings' },
      { to: '/admin/releases', label: 'staff.releases' },
      { to: '/admin/instructions', label: 'staff.instructions' },
    ],
  },
  {
    id: 'mine',
    title: 'staff.mine',
    links: [
      { to: '/mine/notes', label: 'staff.notes' },
      { to: '/mine/comments', label: 'staff.myComments' },
    ],
  },
];

export function staffGroups(admin: boolean, helpRequestsEnabled: boolean): StaffGroup[] {
  return STAFF_GROUPS.filter((group) => admin || !group.adminOnly).map((group) => ({
    ...group,
    links: group.links.filter(
      (link) =>
        (admin || !link.adminOnly) && (helpRequestsEnabled || link.to !== '/help-requests/review'),
    ),
  }));
}
