export const xpPacks = [
  { id: '100-xp', xp: 100, amountPaise: 1000 },
  { id: '500-xp', xp: 500, amountPaise: 5000 },
  { id: '1000-xp', xp: 1000, amountPaise: 10000 },
];

const minute = 60_000;
const day = 24 * 60 * minute;
// India Standard Time is UTC+05:30 throughout the year.
const campusDay = time => Math.floor((time + 330 * minute) / day);

export const xpTasks = [
  {
    id: 'bio', title: 'Write your bio', description: 'Add a short bio to your profile.',
    xp: 100, action: 'Add bio', field: 'bio', eligible: row => Boolean(row.bio),
  },
  {
    id: 'link', title: 'Share a project', description: 'Add a link to your project, portfolio or club.',
    xp: 150, action: 'Add link', field: 'linkUrl', eligible: row => Boolean(row.link_url),
  },
  {
    id: 'slogan', title: 'Post a daily slogan', description: 'Publish a new slogan today. This task refreshes at midnight IST.',
    xp: 25, action: 'Post slogan', field: 'slogan', period: campusDay,
    eligible: (row, time) => Boolean(row.slogan) && campusDay(row.slogan_at) === campusDay(time),
  },
];

export const taskRef = (task, at) => task.period ? task.id + ':' + task.period(at) : task.id;
