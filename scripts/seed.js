// Populates the question bank with sample trivia so there's something to
// run through immediately after a fresh install. Safe to re-run: it skips
// seeding if questions already exist.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db } = require('../server/db');
const questions = require('../server/questions');

const existing = questions.listQuestions();
if (existing.length > 0) {
  console.log(`Question bank already has ${existing.length} question(s) — skipping seed.`);
  process.exit(0);
}

const uploadsDir = path.join(__dirname, '..', 'uploads', 'questions');
fs.mkdirSync(uploadsDir, { recursive: true });

const seedImageSrc = path.join(__dirname, '..', 'seed-assets', 'demo-flag.jpg');
let flagImagePath = null;
if (fs.existsSync(seedImageSrc)) {
  const filename = `${crypto.randomUUID()}.jpg`;
  fs.copyFileSync(seedImageSrc, path.join(uploadsDir, filename));
  flagImagePath = `/uploads/questions/${filename}`;
}

const sampleQuestions = [
  {
    text: 'What was the name of the coffee shop everyone kept meaning to try in Morningside?',
    choices: ['The Daily Grind', 'Bean There', 'Cup & Commons', 'Roast & Toast'],
    correctIndex: 0,
    durationSeconds: 20,
  },
  {
    text: 'How many continents are there on Earth?',
    choices: ['5', '6', '7', '8'],
    correctIndex: 2,
    durationSeconds: 15,
  },
  {
    text: 'Which planet is known as the Red Planet?',
    choices: ['Venus', 'Mars', 'Jupiter', 'Saturn'],
    correctIndex: 1,
    durationSeconds: 15,
  },
  {
    text: 'This flag has a plain white background with a large solid circle in the middle. Which country is it?',
    choices: ['Japan', 'South Korea', 'Bangladesh', 'Vietnam'],
    correctIndex: 0,
    durationSeconds: 20,
    imagePath: flagImagePath,
  },
  {
    text: "In what year did the Berlin Wall come down?",
    choices: ['1987', '1989', '1991', '1993'],
    correctIndex: 1,
    durationSeconds: 20,
  },
  {
    text: 'Which of these is NOT one of the five boroughs of New York City?',
    choices: ['Queens', 'The Bronx', 'Brooklyn Heights', 'Staten Island'],
    correctIndex: 2,
    durationSeconds: 20,
  },
  {
    text: 'What is the smallest prime number?',
    choices: ['0', '1', '2', '3'],
    correctIndex: 2,
    durationSeconds: 15,
  },
  {
    text: 'Midweek Mingles trivia night — who is hosting tonight?',
    choices: ['A trivia robot', 'Dean Stevens', 'A mystery guest', 'Nobody, it runs itself'],
    correctIndex: 1,
    durationSeconds: 15,
  },
];

for (const q of sampleQuestions) {
  questions.createQuestion(q);
}

console.log(`Seeded ${sampleQuestions.length} sample questions.`);
db.close();
