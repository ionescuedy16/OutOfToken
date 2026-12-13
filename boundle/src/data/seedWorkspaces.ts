import type { DemoUser, Workspace } from '../types';

export const DEFAULT_DEPARTMENTS = [
  'Product & Tech',
  'Marketing',
  'Producție & Ops',
  'Financiar',
  'HR & Legal',
  'Other',
];

const WORKSPACE_ROSTER_PRESETS: Record<
  string,
  {
    domain: string;
    superAdmin: string;
    deptAdmins: string[];
    members: string[];
  }
> = {
  'ws-canvasgate': {
    domain: 'canvasgate.dev',
    superAdmin: 'Erik Constantinescu',
    deptAdmins: ['Bogdan Oprea', 'Irina Rusu', 'Paul Ciobanu', 'Mădălina Preda', 'Victor Matei'],
    members: ['Denisa Mocanu', 'Horia Dumitrescu', 'Ioana Gheorghe'],
  },
  'ws-bible-chat': {
    domain: 'biblechat.app',
    superAdmin: 'Laurențiu Pop',
    deptAdmins: ['Cătălina Barbu', 'Tudor Vasile', 'Oana Neagu', 'Gabriel Ilie', 'Raluca Dobre'],
    members: ['Ana-Maria Toma', 'Cristian Munteanu', 'Bianca Stoica'],
  },
  'ws-beach-please': {
    domain: 'beachplease.ro',
    superAdmin: 'Andrei Șelaru',
    deptAdmins: ['Marius Nistor', 'Daria Florescu', 'Ștefan Lungu', 'Alina Voicu', 'Robert Crăciun'],
    members: ['Teodora Petre', 'Darius Chiriță', 'Simona Dragomir'],
  },
};

function initialsFor(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');
}

function emailSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.|\.$/g, '');
}

export function createDefaultUsersForDepartments(
  departments: string[],
  wsId = 'boundle'
): DemoUser[] {
  const depts = departments.length > 0 ? departments : DEFAULT_DEPARTMENTS;
  const preset = WORKSPACE_ROSTER_PRESETS[wsId] ?? {
    domain: `${wsId.replace(/^ws-/, '').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'boundle'}.io`,
    superAdmin: 'Alex Ionescu',
    deptAdmins: ['Andrei Radu', 'Ioana Stan', 'Mihai Ene', 'Sofia Marin', 'Dan Pavel', 'Cristina Luca'],
    members: ['Maria Popescu', 'Vlad Georgescu', 'Elena Dumitru'],
  };

  const now = new Date().toISOString();
  const superAdmin: DemoUser = {
    id: `${wsId}-user-super`,
    name: preset.superAdmin,
    email: `${emailSlug(preset.superAdmin)}@${preset.domain}`,
    initials: initialsFor(preset.superAdmin),
    role: 'admin',
    createdAt: now,
  };

  const deptAdmins: DemoUser[] = depts.map((dept, index) => {
    const name = preset.deptAdmins[index % preset.deptAdmins.length];
    return {
      id: `${wsId}-user-dept-${index + 1}`,
      name,
      email: `${emailSlug(name)}@${preset.domain}`,
      initials: initialsFor(name),
      role: 'departmentAdmin',
      department: dept,
      createdAt: now,
    };
  });

  const members: DemoUser[] = preset.members.map((name, index) => ({
    id: `${wsId}-user-mem-${index + 1}`,
    name,
    email: `${emailSlug(name)}@${preset.domain}`,
    initials: initialsFor(name),
    role: 'member',
    department: depts[index % depts.length],
    createdAt: now,
  }));

  return [superAdmin, ...deptAdmins, ...members];
}

export function createCanvasGateWorkspace(): Workspace {
  const departments = ['Product & Tech', 'Marketing', 'Producție & Ops', 'Financiar', 'Enterprise Sales', 'Other'];
  return {
    id: 'ws-canvasgate',
    name: 'CanvasGate Studio',
    tagline: 'Obsidian Canvas workflow studio',
    domain: 'Local deterministic workflows with explicit context contracts, agent calls, and offline replay',
    accentColor: 'indigo',
    departments,
    users: createDefaultUsersForDepartments(departments, 'ws-canvasgate'),
    techStack: ['Python 3.11', 'Obsidian Canvas', 'PyYAML', 'JSON Schema', 'JavaScript', 'C# Windows desktop'],
    canvasGate: {
      canvasFile: 'BundleForge Idea Filter.canvas',
      enforceGate: false,
    },
    ideas: [],
    bundles: [],
  };
}

export function createSeedWorkspaces(): Workspace[] {
  return [
    createCanvasGateWorkspace(),
    {
      id: 'ws-bible-chat',
      name: 'Bible Chat',
      tagline: 'Consumer Tech & AI App',
      domain: 'Mobile Spiritual & Guided Reflection App',
      accentColor: 'indigo',
      departments: ['Product & Tech', 'Marketing', 'Producție & Content', 'Financiar', 'Community', 'Other'],
      users: createDefaultUsersForDepartments(
        ['Product & Tech', 'Marketing', 'Producție & Content', 'Financiar', 'Community', 'Other'],
        'ws-bible-chat'
      ),
      techStack: [
        'React Native (iOS/Android)',
        'Node.js / Genezio Serverless',
        'PostgreSQL',
        'LLM Orchestrator API',
        'Firebase Cloud Messaging',
      ],
      canvasGate: {
        canvasFile: 'BibleChat Idea Filter.canvas',
        enforceGate: false,
      },
      ideas: [
        {
          id: 'bc-idea-1',
          text: 'Users drop off after day 3; we need a daily streak counter with gentle evening reminders.',
          author: 'Retention PM',
          department: 'Product & Tech',
          createdAt: '2d ago',
          status: 'bundled',
          bundleId: 'bc-bundle-1',
          feasibilityScore: 9.5,
          aiReasoning:
            'High-leverage retention hook. Directly aligns with evening notification pipeline in Firebase Cloud Messaging and user engagement tables in PostgreSQL.',
          tags: ['retention', 'streak', 'reminders', 'habit', 'notifications'],
        },
        {
          id: 'bc-idea-2',
          text: 'Allow users to save specific AI prayer/reflection responses into a personal journal.',
          author: 'Product Design',
          department: 'Product & Tech',
          createdAt: '2d ago',
          status: 'bundled',
          bundleId: 'bc-bundle-1',
          feasibilityScore: 9.2,
          aiReasoning:
            'Natural extension of LLM Orchestrator outputs. Low schema overhead in PostgreSQL and increases emotional switching cost.',
          tags: ['journal', 'prayer', 'reflection', 'ai', 'save'],
        },
        {
          id: 'bc-idea-3',
          text: 'Add a 2-minute morning audio breathing + verse reflection mode before starting the day.',
          author: 'Content Lead',
          department: 'Producție & Content',
          createdAt: '1d ago',
          status: 'bundled',
          bundleId: 'bc-bundle-1',
          feasibilityScore: 9.4,
          aiReasoning:
            'Complements the evening streak reminder to create a full morning-to-evening habit loop inside React Native.',
          tags: ['morning', 'audio', 'verse', 'reflection', 'habit'],
        },
        {
          id: 'bc-idea-4',
          text: 'Partner with local church youth groups for shared reading plans.',
          author: 'Community Growth',
          department: 'Marketing',
          createdAt: '14h ago',
          status: 'pending',
          feasibilityScore: 7.8,
          aiReasoning:
            'Strong organic acquisition channel, but needs a complementary social/group feature before bundling into a full release.',
          tags: ['community', 'church', 'groups', 'reading', 'social'],
        },
        {
          id: 'bc-idea-5',
          text: 'Change the app icon to neon green.',
          author: 'Anonymous',
          department: 'Marketing',
          createdAt: '6h ago',
          status: 'rejected',
          feasibilityScore: 2.1,
          aiReasoning:
            'Rejected as Low-Impact Noise: Purely cosmetic preference that conflicts with calm spiritual brand positioning and has no measurable retention or revenue impact.',
          tags: ['cosmetic', 'noise'],
        },
      ],
      bundles: [
        {
          id: 'bc-bundle-1',
          title: 'Daily Guided Habit & Reflection Loop',
          department: 'Product & Tech',
          summary:
            'Unifies morning 2-minute audio verse reflections, one-tap AI prayer journaling, and a gentle evening streak reminder into a single cohesive Day-1 to Day-30 retention engine.',
          publicDescription:
            'Build a calm daily rhythm: start with a 2-minute morning audio reflection, bookmark meaningful AI prayers into your personal journal, and keep your streak alive with gentle evening reminders.',
          feasibilityScore: 9.4,
          effort: 'M',
          status: 'Ready to Build',
          isPublic: true,
          upvotes: 142,
          hasUpvoted: false,
          sourceIdeaIds: ['bc-idea-1', 'bc-idea-2', 'bc-idea-3'],
          tags: ['habit', 'streak', 'journal', 'morning', 'verse', 'widget', 'reminder', 'reflection'],
          updatedAt: 'Today',
          blueprint: {
            executiveSummary:
              'Combining morning audio reflections, AI prayer journaling, and streak-aware evening reminders closes the Day-3 drop-off gap by anchoring Bible Chat to two predictable daily rituals.',
            businessImpact:
              'Projected +28% Day-7 retention and +19% weekly active sessions by turning passive chat usage into a persistent personal spiritual journal.',
            stackMapping: [
              {
                layer: 'Mobile Frontend',
                technology: 'React Native (iOS/Android)',
                responsibility:
                  'Render MorningAudioPlayerModal, StreakHeaderBadge, and one-tap "Save to Journal" action on AI chat bubbles.',
              },
              {
                layer: 'Serverless API',
                technology: 'Node.js / Genezio Serverless',
                responsibility:
                  'Host HabitService and JournalService classes; run scheduled cron job to evaluate streaks and queue evening nudges.',
              },
              {
                layer: 'Primary Database',
                technology: 'PostgreSQL',
                responsibility:
                  'Store user_streaks, journal_entries, and daily_reflection_sessions with timezone-aware date indexing.',
              },
              {
                layer: 'AI Layer',
                technology: 'LLM Orchestrator API',
                responsibility:
                  'Generate personalized 2-minute morning verse scripts and auto-tag saved prayer journal entries by theme.',
              },
              {
                layer: 'Messaging',
                technology: 'Firebase Cloud Messaging',
                responsibility:
                  'Deliver timezone-localized gentle evening reminders to users who have not yet logged a reflection today.',
              },
            ],
            databaseSchema: `CREATE TABLE user_streaks (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  current_streak INT NOT NULL DEFAULT 0,
  longest_streak INT NOT NULL DEFAULT 0,
  last_completed_date DATE NOT NULL,
  reminder_time_local TIME DEFAULT '20:00:00',
  timezone VARCHAR(64) NOT NULL DEFAULT 'UTC'
);

CREATE TABLE journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_message_id UUID,
  verse_reference VARCHAR(120),
  content TEXT NOT NULL,
  mood_tag VARCHAR(40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_journal_user_created ON journal_entries(user_id, created_at DESC);`,
            apiEndpoints: [
              {
                method: 'POST',
                path: '/api/v1/habits/complete-session',
                description: 'Logs morning audio or chat reflection and atomically increments PostgreSQL streak.',
              },
              {
                method: 'POST',
                path: '/api/v1/journal/entries',
                description: 'Persists a bookmarked AI prayer/reflection response with LLM-inferred mood tags.',
              },
              {
                method: 'GET',
                path: '/api/v1/reflections/morning-daily',
                description: 'Fetches today’s 2-minute guided breathing & verse audio manifest.',
              },
              {
                method: 'WEBHOOK',
                path: '/cron/fcm-evening-nudges',
                description: 'Genezio scheduled trigger that dispatches FCM reminders for incomplete streaks.',
              },
            ],
            roadmap: [
              {
                step: 1,
                title: 'PostgreSQL Migration & Streak Service',
                details: 'Add user_streaks and journal_entries tables; implement timezone-safe streak calculation in Genezio.',
                complexity: 'S',
              },
              {
                step: 2,
                title: 'One-Tap AI Prayer Journaling UI',
                details: 'Add bookmark action to React Native chat bubbles and build the searchable Personal Journal tab.',
                complexity: 'M',
              },
              {
                step: 3,
                title: '2-Minute Morning Audio Reflection Mode',
                details: 'Integrate react-native-track-player with guided breathing timer and daily verse overlay.',
                complexity: 'M',
              },
              {
                step: 4,
                title: 'FCM Evening Reminder Scheduler',
                details: 'Configure Genezio hourly cron to batch-send gentle Firebase Cloud Messaging nudges by user timezone.',
                complexity: 'S',
              },
            ],
            generatedForStack: [
              'React Native (iOS/Android)',
              'Node.js / Genezio Serverless',
              'PostgreSQL',
              'LLM Orchestrator API',
              'Firebase Cloud Messaging',
            ],
            generatedAt: 'Pre-generated',
          },
        },
      ],
    },
    {
      id: 'ws-beach-please',
      name: 'Beach, Please! / Global Stage',
      tagline: 'Festival & Entertainment',
      domain: 'Large-Scale Music Festival & Fan Engagement Platform',
      accentColor: 'amber',
      departments: ['Producție & Scenă', 'Marketing', 'Financiar & Ticketing', 'Product & Tech', 'VIP & Merch', 'Other'],
      users: createDefaultUsersForDepartments(
        ['Producție & Scenă', 'Marketing', 'Financiar & Ticketing', 'Product & Tech', 'VIP & Merch', 'Other'],
        'ws-beach-please'
      ),
      premiumFeatures: ['artist-research', 'lineup-optimizer', 'digital-twin'],
      techStack: [
        'Next.js Web App',
        'Ticketing & RFID Wristband API',
        'WhatsApp Business & Push CRM',
        'Stripe',
        'Mapbox GL',
      ],
      canvasGate: {
        canvasFile: 'BeachPlease Idea Filter.canvas',
        enforceGate: false,
      },
      ideas: [
        {
          id: 'bp-idea-1',
          text: 'Let fans vote on which surprise track an artist should play next during the set.',
          author: 'Stage Director',
          department: 'Producție & Scenă',
          createdAt: '3d ago',
          status: 'bundled',
          bundleId: 'bp-bundle-1',
          feasibilityScore: 9.0,
          aiReasoning:
            'High crowd energy driver. Easily delivered as a real-time voting widget inside the Next.js Web App backed by RFID check-in verification.',
          tags: ['vote', 'stage', 'artist', 'crowd', 'live'],
        },
        {
          id: 'bp-idea-2',
          text: 'Send instant push alerts when a secret guest is about to walk on the Mainstage.',
          author: 'VIP Experience',
          department: 'Marketing',
          createdAt: '2d ago',
          status: 'bundled',
          bundleId: 'bp-bundle-1',
          feasibilityScore: 9.3,
          aiReasoning:
            'Pairs directly with live stage voting to drive immediate Mainstage foot traffic via WhatsApp Business & Push CRM.',
          tags: ['push', 'alerts', 'secret', 'guest', 'mainstage', 'live'],
        },
        {
          id: 'bp-idea-3',
          text: 'Unlock exclusive merch drops only for people physically checked in at the festival.',
          author: 'Merch & Commerce',
          department: 'Financiar & Ticketing',
          createdAt: '9h ago',
          status: 'pending',
          feasibilityScore: 8.6,
          aiReasoning:
            'Strong Stripe + RFID Wristband monetization play. Ready to bundle once paired with a complementary fast-lane or location-based perk.',
          tags: ['merch', 'rfid', 'wristband', 'exclusive', 'drop', 'checkin'],
        },
      ],
      bundles: [
        {
          id: 'bp-bundle-1',
          title: 'Live Crowd Interactive Stage & Surprise Drop',
          department: 'Producție & Scenă',
          summary:
            'Connects real-time Mainstage surprise guest push alerts with live crowd track-voting, verified via active RFID festival wristbands.',
          publicDescription:
            'Shape the show in real time: get instant alerts minutes before a secret guest hits the Mainstage and vote live on the next surprise track.',
          feasibilityScore: 9.1,
          effort: 'M',
          status: 'In Blueprint',
          isPublic: true,
          upvotes: 389,
          hasUpvoted: false,
          sourceIdeaIds: ['bp-idea-1', 'bp-idea-2'],
          tags: ['live', 'stage', 'vote', 'guest', 'push', 'mainstage', 'crowd'],
          updatedAt: 'Today',
          blueprint: {
            executiveSummary:
              'Unifying secret guest push alerts with real-time track voting transforms passive festival attendees into an active, hype-amplifying crowd while leveraging existing RFID check-in telemetry.',
            businessImpact:
              'Increases festival web-app engagement by 3.4x during peak evening sets and unlocks sponsorable live-poll moments on the Mainstage LED screens.',
            stackMapping: [
              {
                layer: 'Fan Web Experience',
                technology: 'Next.js Web App',
                responsibility:
                  'Serve edge-cached LiveStageVoteCard and real-time countdown banner with optimistic vote tallying.',
              },
              {
                layer: 'Attendee Verification',
                technology: 'Ticketing & RFID Wristband API',
                responsibility:
                  'Validate that voters are physically checked into the festival grounds to prevent remote bot manipulation.',
              },
              {
                layer: 'Real-Time Alerts',
                technology: 'WhatsApp Business & Push CRM',
                responsibility:
                  'Broadcast sub-5-second "Secret Guest Incoming" alerts segmented by attendees currently on-site.',
              },
              {
                layer: 'Venue Context',
                technology: 'Mapbox GL',
                responsibility:
                  'Display walking ETA and live crowd density heatmap pin pointing directly to the Mainstage.',
              },
            ],
            databaseSchema: `CREATE TABLE stage_polls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stage_name VARCHAR(64) NOT NULL,
  artist_name VARCHAR(120) NOT NULL,
  options JSONB NOT NULL,
  closes_at TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE stage_votes (
  poll_id UUID NOT NULL REFERENCES stage_polls(id) ON DELETE CASCADE,
  rfid_band_id VARCHAR(64) NOT NULL,
  selected_option_id VARCHAR(64) NOT NULL,
  voted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (poll_id, rfid_band_id)
);`,
            apiEndpoints: [
              {
                method: 'POST',
                path: '/api/stage/polls/:id/vote',
                description: 'Verifies active RFID wristband check-in and records a deduplicated live track vote.',
              },
              {
                method: 'POST',
                path: '/api/stage/surprise-alert',
                description: 'Triggers WhatsApp Business & Push CRM broadcast to all checked-in festival attendees.',
              },
              {
                method: 'GET',
                path: '/api/stage/polls/active',
                description: 'Returns live poll options and aggregated percentages for Next.js and LED stage screens.',
              },
              {
                method: 'WEBHOOK',
                path: '/api/webhooks/rfid-checkin',
                description: 'Ingests gate scan events from the Ticketing & RFID Wristband API to update on-site audience.',
              },
            ],
            roadmap: [
              {
                step: 1,
                title: 'RFID On-Site Audience Sync',
                details: 'Subscribe to Ticketing & RFID Wristband API gate-scan webhooks to maintain an active on-site fan set.',
                complexity: 'S',
              },
              {
                step: 2,
                title: 'Next.js Live Poll & Edge Tallying',
                details: 'Build mobile-first voting UI with rate-limited API route and 1-second polling/SSE for stage screens.',
                complexity: 'M',
              },
              {
                step: 3,
                title: 'Secret Guest CRM Trigger Panel',
                details: 'Create a 1-click stage-manager trigger that fires segmented WhatsApp & Push CRM alerts.',
                complexity: 'S',
              },
              {
                step: 4,
                title: 'Mapbox GL Mainstage Deep-Link',
                details: 'Deep-link push alerts straight to the Mapbox GL festival map with walking direction to Mainstage.',
                complexity: 'M',
              },
            ],
            generatedForStack: [
              'Next.js Web App',
              'Ticketing & RFID Wristband API',
              'WhatsApp Business & Push CRM',
              'Stripe',
              'Mapbox GL',
            ],
            generatedAt: 'Pre-generated',
          },
        },
      ],
    },
  ];
}
