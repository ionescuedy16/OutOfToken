import type { MobileWorkspace } from './types';

export function createInitialWorkspaces(): MobileWorkspace[] {
  return [
    {
      id: 'ws-bible-chat',
      name: 'Bible Chat',
      domain: 'Mobile Spiritual & Guided Reflection App',
      canvasFile: 'BibleChat Idea Filter.canvas',
      departments: ['Product & Tech', 'Marketing', 'Producție & Content', 'Financiar'],
      techStack: [
        'React Native (iOS/Android)',
        'Node.js / Genezio Serverless',
        'PostgreSQL',
        'LLM Orchestrator API',
        'Firebase Cloud Messaging',
      ],
      pendingIdeas: [
        {
          id: 'bc-idea-4',
          text: 'Partner with local church youth groups for shared reading plans.',
        },
      ],
      bundles: [
        {
          id: 'bc-bundle-1',
          title: 'Daily Guided Habit & Reflection Loop',
          description:
            'Începe ziua cu o reflecție audio de 2 minute, salvează rugăciunile AI într-un jurnal personal și păstrează streak-ul cu remindere blânde de seară.',
          department: 'Product & Tech',
          status: 'Ready to Build',
          isPublic: true,
          sourceCount: 3,
          score: 142,
          userVote: 0,
          tags: ['habit', 'streak', 'journal', 'morning', 'verse', 'widget', 'reminder'],
          updatedAt: 'Azi',
        },
        {
          id: 'bc-bundle-2',
          title: 'Shared Church & Youth Reading Circles',
          description:
            'Planuri comune de lectură cu grupuri de tineri, check-in zilnic și întrebări de reflecție sincronizate pentru comunități locale.',
          department: 'Marketing',
          status: 'Planned',
          isPublic: false,
          sourceCount: 2,
          score: 64,
          userVote: 0,
          tags: ['church', 'groups', 'reading', 'community', 'circle'],
          updatedAt: 'Ieri',
        },
        {
          id: 'bc-bundle-3',
          title: 'Offline Audio Devotionals & Sleep Mode',
          description:
            'Descarcă sesiunile ghidate pentru ascultare fără internet și setează timer de oprire automată seara.',
          department: 'Producție & Content',
          status: 'In Blueprint',
          isPublic: false,
          sourceCount: 2,
          score: 49,
          userVote: 0,
          tags: ['audio', 'offline', 'sleep', 'timer', 'devotional'],
          updatedAt: 'Acum 2 zile',
        },
      ],
      examples: [
        'Add an iOS lock screen widget showing daily verse and streak',
        'Let youth groups start weekly shared reading challenges',
        'Change the app icon to neon green',
      ],
    },
    {
      id: 'ws-beach-please',
      name: 'Beach, Please!',
      domain: 'Large-Scale Music Festival & Fan Engagement Platform',
      canvasFile: 'BeachPlease Idea Filter.canvas',
      departments: ['Producție & Scenă', 'Marketing', 'Financiar & Ticketing', 'Product & Tech'],
      techStack: [
        'Next.js Web App',
        'Ticketing & RFID Wristband API',
        'WhatsApp Business & Push CRM',
        'Stripe',
        'Mapbox GL',
      ],
      pendingIdeas: [
        {
          id: 'bp-idea-3',
          text: 'Unlock exclusive merch drops only for people physically checked in at the festival.',
        },
      ],
      bundles: [
        {
          id: 'bp-bundle-1',
          title: 'Live Crowd Interactive Stage & Surprise Drop',
          description:
            'Primește alerte instant cu câteva minute înainte să urce un invitat secret pe Mainstage și votează live următoarea piesă.',
          department: 'Producție & Scenă',
          status: 'In Blueprint',
          isPublic: true,
          sourceCount: 2,
          score: 389,
          userVote: 0,
          tags: ['live', 'stage', 'vote', 'guest', 'push', 'mainstage'],
          updatedAt: 'Azi',
        },
        {
          id: 'bp-bundle-2',
          title: 'RFID Fast-Lane Merch & VIP Perks',
          description:
            'Deblochează drop-uri limitate de merch și acces rapid pe baza brățării RFID scanate la intrarea în festival.',
          department: 'Financiar & Ticketing',
          status: 'Planned',
          isPublic: false,
          sourceCount: 2,
          score: 215,
          userVote: 0,
          tags: ['rfid', 'wristband', 'merch', 'fast-lane', 'drop'],
          updatedAt: 'Ieri',
        },
      ],
      examples: [
        'Give fans with RFID wristbands fast-lane access to merch drops',
        'Send live ETA walking alerts to Mainstage for secret guests',
        'Make the website neon yellow',
      ],
    },
    {
      id: 'ws-canvasgate',
      name: 'CanvasGate Studio',
      domain: 'Local deterministic workflows with explicit context contracts and offline replay',
      canvasFile: 'BundleForge Idea Filter.canvas',
      departments: ['Product & Tech', 'Marketing', 'Producție & Ops', 'Financiar'],
      techStack: ['Python 3.11', 'Obsidian Canvas', 'PyYAML', 'JSON Schema', 'JavaScript'],
      pendingIdeas: [],
      bundles: [
        {
          id: 'cg-bundle-1',
          title: 'Offline Snapshot Diff & Visual Replay',
          description:
            'Compară două rulări deterministe side-by-side în Studio pentru a vedea exact ce nod sau contract a schimbat decizia.',
          department: 'Product & Tech',
          status: 'Ready to Build',
          isPublic: true,
          sourceCount: 3,
          score: 94,
          userVote: 0,
          tags: ['replay', 'diff', 'snapshot', 'canvas', 'studio'],
          updatedAt: 'Azi',
        },
        {
          id: 'cg-bundle-2',
          title: 'Markdown Audit Export for PR Reviews',
          description:
            'Exportă automat traseul de decizie al gate-urilor și hash-ul politicii într-un sumar curat pentru Pull Requests.',
          department: 'Producție & Ops',
          status: 'Planned',
          isPublic: false,
          sourceCount: 2,
          score: 57,
          userVote: 0,
          tags: ['audit', 'export', 'markdown', 'gate', 'review'],
          updatedAt: 'Ieri',
        },
      ],
      examples: [
        'Add side-by-side diff between two offline CanvasGate replay snapshots',
        'Export gate decision traces as Markdown for PR review',
        'Make sidebar buttons rainbow neon',
      ],
    },
  ];
}
