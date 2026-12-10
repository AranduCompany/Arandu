import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../../scripts/pr-lifecycle/plan.mjs';
const repo="AranduCompany/Arandu", now=1796904000000;
const pr={"state":"open","draft":false,"number":443,"base":{"ref":"main"},"head":{"repo":{"full_name":"AranduCompany/Arandu"},"ref":"fix/branch","sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"labels":[],"mergeable":true,"mergeable_state":"behind","auto_merge":null};
const cases=[
  [
    "stale cancelled updates before retry",
    {},
    {
      "behind_by": 2,
      "status": "diverged"
    },
    [
      {
        "id": 42,
        "head_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "event": "pull_request",
        "path": ".github/workflows/ci.yml",
        "pull_requests": [
          {
            "number": 443
          }
        ],
        "status": "completed",
        "conclusion": "cancelled",
        "run_attempt": 1,
        "created_at": "2026-12-10T10:00:00Z",
        "updated_at": "2026-12-10T11:00:00Z"
      }
    ],
    "update"
  ],
  [
    "current cancelled retries once",
    {},
    {
      "behind_by": 0,
      "status": "ahead"
    },
    [
      {
        "id": 42,
        "head_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "event": "pull_request",
        "path": ".github/workflows/ci.yml",
        "pull_requests": [
          {
            "number": 443
          }
        ],
        "status": "completed",
        "conclusion": "cancelled",
        "run_attempt": 1,
        "created_at": "2026-12-10T10:00:00Z",
        "updated_at": "2026-12-10T11:00:00Z"
      }
    ],
    "retry"
  ],
  [
    "active CI preserved",
    {},
    {
      "behind_by": 2,
      "status": "diverged"
    },
    [
      {
        "id": 42,
        "head_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "event": "pull_request",
        "path": ".github/workflows/ci.yml",
        "pull_requests": [
          {
            "number": 443
          }
        ],
        "status": "in_progress",
        "conclusion": "cancelled",
        "run_attempt": 1,
        "created_at": "2026-12-10T10:00:00Z",
        "updated_at": "2026-12-10T11:00:00Z"
      }
    ],
    "hold"
  ],
  [
    "draft preserved",
    {
      "draft": true
    },
    {
      "behind_by": 2,
      "status": "diverged"
    },
    [],
    "hold"
  ],
  [
    "conflict preserved",
    {
      "mergeable": false
    },
    {
      "behind_by": 2,
      "status": "diverged"
    },
    [],
    "hold"
  ],
  [
    "native armed preserved",
    {
      "auto_merge": {}
    },
    {
      "behind_by": 2,
      "status": "diverged"
    },
    [],
    "hold"
  ],
  [
    "retry capped",
    {},
    {
      "behind_by": 0,
      "status": "ahead"
    },
    [
      {
        "id": 42,
        "head_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "event": "pull_request",
        "path": ".github/workflows/ci.yml",
        "pull_requests": [
          {
            "number": 443
          }
        ],
        "status": "completed",
        "conclusion": "cancelled",
        "run_attempt": 2,
        "created_at": "2026-12-10T10:00:00Z",
        "updated_at": "2026-12-10T11:00:00Z"
      }
    ],
    "hold"
  ],
  [
    "deterministic failure not retried",
    {},
    {
      "behind_by": 0,
      "status": "ahead"
    },
    [
      {
        "id": 42,
        "head_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "event": "pull_request",
        "path": ".github/workflows/ci.yml",
        "pull_requests": [
          {
            "number": 443
          }
        ],
        "status": "completed",
        "conclusion": "failure",
        "run_attempt": 1,
        "created_at": "2026-12-10T10:00:00Z",
        "updated_at": "2026-12-10T11:00:00Z"
      }
    ],
    "hold"
  ],
  [
    "foreign run not retried",
    {},
    {
      "behind_by": 0,
      "status": "ahead"
    },
    [
      {
        "id": 42,
        "head_sha": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "event": "pull_request",
        "path": ".github/workflows/ci.yml",
        "pull_requests": [
          {
            "number": 443
          }
        ],
        "status": "completed",
        "conclusion": "cancelled",
        "run_attempt": 1,
        "created_at": "2026-12-10T10:00:00Z",
        "updated_at": "2026-12-10T11:00:00Z"
      }
    ],
    "hold"
  ],
  [
    "hold label",
    {
      "labels": [
        {
          "name": "sync:hold"
        }
      ]
    },
    {
      "behind_by": 2,
      "status": "diverged"
    },
    [],
    "hold"
  ],
  [
    "cooldown",
    {},
    {
      "behind_by": 0,
      "status": "ahead"
    },
    [
      {
        "id": 42,
        "head_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "event": "pull_request",
        "path": ".github/workflows/ci.yml",
        "pull_requests": [
          {
            "number": 443
          }
        ],
        "status": "completed",
        "conclusion": "cancelled",
        "run_attempt": 1,
        "created_at": "2026-12-10T10:00:00Z",
        "updated_at": "2026-12-10T11:59:00Z"
      }
    ],
    "hold"
  ],
  [
    "fork",
    {
      "head": {
        "repo": {
          "full_name": "other/repo"
        },
        "ref": "fix/branch",
        "sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      }
    },
    {
      "behind_by": 2,
      "status": "diverged"
    },
    [],
    "hold"
  ],
  [
    "unknown comparison",
    {},
    null,
    [],
    "hold"
  ],
  [
    "active older run preserved",
    {},
    {
      "behind_by": 0,
      "status": "ahead"
    },
    [
      {
        "id": 42,
        "head_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "event": "pull_request",
        "path": ".github/workflows/ci.yml",
        "pull_requests": [
          {
            "number": 443
          }
        ],
        "status": "completed",
        "conclusion": "cancelled",
        "run_attempt": 1,
        "created_at": "2026-12-10T10:00:00Z",
        "updated_at": "2026-12-10T11:00:00Z"
      },
      {
        "id": 41,
        "head_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "event": "pull_request",
        "path": ".github/workflows/ci.yml",
        "pull_requests": [
          {
            "number": 443
          }
        ],
        "status": "queued",
        "conclusion": "cancelled",
        "run_attempt": 1,
        "created_at": "2026-12-10T10:00:00Z",
        "updated_at": "2026-12-10T11:00:00Z"
      }
    ],
    "hold"
  ]
];
for (const [name,patch,comparison,runs,want] of cases) {
  test(name,()=>assert.equal(decide({pr:{...pr,...patch},repo,comparison,runs,now}).kind,want));
}


test('active CI on an earlier head prevents update', () => {
  const older = {head_sha:'b'.repeat(40), event:'pull_request', path:'.github/workflows/ci.yml', pull_requests:[{number:443}], status:'in_progress'};
  assert.equal(decide({pr,repo,comparison:{behind_by:1,status:'behind'},runs:[older],now}).kind,'hold');
});
test('startup failure has a single bounded recovery', () => {
  const run = {id:43,head_sha:pr.head.sha,event:'pull_request',path:'.github/workflows/ci.yml',pull_requests:[{number:443}],status:'completed',conclusion:'startup_failure',run_attempt:1,created_at:'2026-12-10T10:00:00Z',updated_at:'2026-12-10T11:00:00Z'};
  const facts = {pr,repo,comparison:{behind_by:0,status:'ahead'},runs:[run],now};
  assert.equal(decide(facts).kind,'retry');
  assert.equal(decide({...facts,runs:[{...run,run_attempt:2}]}).kind,'hold');
});
