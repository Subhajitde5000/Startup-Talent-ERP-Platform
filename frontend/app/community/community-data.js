// community-data.js - Community UI configuration (role banners/copy).
//
// The demo stores that used to live here (INITIAL_POSTS, the localStorage
// post/RSVP managers, analyzePostCompliance and the demo AMA schedule)
// were ported to the real backend in Steps 10e-10h: the feed comes from
// GET /community/feed, polls from the 10f endpoints, the compose
// compliance preview from POST /community/compose/scan, and the demo
// records now live in backend/scripts/seed_dev.py (dev only). The AMA
// schedule returns with Step 10i.

export const ROLE_COMMUNITY_CONFIG = {
  global: {
    roleKey: 'global',
    label: 'Global Community',
    personaId: 'user_founder',
    portalUrl: '/',
    communityUrl: '/community',
    banner: {
      tag: 'Global Ecosystem',
      title: 'Startup Talent ERP Global Community Hub',
      description: 'The unified cross-role exchange uniting Founders, Mentors, Investors, Employers, and Tech Talent across the Indian startup ecosystem.',
    },
  },
  startup: {
    roleKey: 'startup',
    label: 'Startup Founder',
    personaId: 'user_founder',
    portalUrl: '/startup/dashboard',
    communityUrl: '/startup/community',
    banner: {
      tag: 'Founder Ecosystem',
      title: 'Founder Peer Exchange & Knowledge Hub',
      description: 'Collaborate with verified founders, get verified solutions from accredited mentors, and share traction milestones without unsolicited sales pitches.',
    },
  },
  mentor: {
    roleKey: 'mentor',
    label: 'Verified Mentor',
    personaId: 'user_mentor',
    portalUrl: '/mentor/dashboard',
    communityUrl: '/mentor/community',
    banner: {
      tag: 'Advisory Circle',
      title: 'Mentor Advisory & Architectural Forum',
      description: 'Answer technical and venture roadblocks for high-growth startups, highlight your domain expertise, and host interactive live AMAs.',
    },
  },
  investor: {
    roleKey: 'investor',
    label: 'Angel Investor',
    personaId: 'user_investor',
    portalUrl: '/investor/dashboard',
    communityUrl: '/investor/community',
    banner: {
      tag: 'Investor Syndicate',
      title: 'Investor Syndicate & Ecosystem Forum',
      description: 'Connect with fellow angels and syndicates, share due-diligence frameworks, answer founder governance questions, and review verified startup milestones.',
    },
  },
  employer: {
    roleKey: 'employer',
    label: 'Verified Employer',
    personaId: 'user_employer',
    portalUrl: '/employer/dashboard',
    communityUrl: '/employer/community',
    banner: {
      tag: 'People & Hiring',
      title: 'Employer & Talent Acquisition Guild',
      description: 'Benchmark ESOP pools, tech compensation bands, hiring workflows, and discuss talent market dynamics.',
    },
  },
  jobseeker: {
    roleKey: 'jobseeker',
    label: 'Talent & Candidate',
    personaId: 'user_jobseeker',
    portalUrl: '/jobseeker/dashboard',
    communityUrl: '/jobseeker/community',
    banner: {
      tag: 'Talent Lounge',
      title: 'Talent & Career Community',
      description: 'Anonymous offer reviews, interview preparation, portfolio critiques, and engineering discussions without recruiter intrusion.',
    },
  },
  admin: {
    roleKey: 'admin',
    label: 'Platform Admin',
    personaId: 'user_admin',
    portalUrl: '/admin/dashboard',
    communityUrl: '/admin/community',
    banner: {
      tag: 'Platform Oversight',
      title: 'Trust & Safety Community Moderation',
      description: 'Full supervisory access across all open spaces and verified role lounges. Review reported posts, enforce anti-solicitation rules, and triage the Flagged Queue.',
    },
  },
};
