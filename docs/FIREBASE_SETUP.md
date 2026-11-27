# Firebase Database & AI Key Setup Guide

By default (`STORAGE_MODE=local`), the project runs out of the box using `backend/data/db.json` so you can test the entire website immediately. Follow these steps to switch to **Firebase Firestore + Realtime Database**.

---

## Step 1: Create a Firebase Project
1. Go to [Firebase Console](https://console.firebase.google.com/) and click **Add project**.
2. Name it (e.g., `smart-digital-notice-board`) and create the project.

## Step 2: Enable Firestore & Realtime Database
1. **Firestore Database:**
   - In the left menu, open **Build → Firestore Database** → **Create database**.
   - Choose **Start in production mode** (the Node.js backend uses `firebase-admin` with privileged credentials).
   - Collections used automatically by the backend:
     - `notices` (title, description, category, priority, noticeDate, status, createdAt, updatedAt)
     - `settings` (collegeName, collegeSubtitle, logoUrl, scrollingBanner, tickerSpeedSec)
     - `state` (`activeDisplay`, `deviceStatus`)
     - `esp32_commands` (command queue & acknowledgements)
     - `voice_logs` (voice command history)

2. **Realtime Database (Optional / Recommended for ESP32 & fast presence):**
   - Open **Build → Realtime Database** → **Create Database**.
   - Copy your database URL (example: `https://your-project-id-default-rtdb.firebaseio.com`).
   - Paths synced automatically:
     - `/noticeBoard/activeDisplay`
     - `/noticeBoard/deviceStatus`
     - `/noticeBoard/latestCommand`

## Step 3: Download the Service Account Key
1. Click the **Gear icon** next to *Project Overview* → **Project settings** → **Service accounts**.
2. Click **Generate new private key** → **Generate key**.
3. Save the downloaded JSON file in the project root as `firebase-service-account.json` (already excluded in `.gitignore` so it is never committed to GitHub).

## Step 4: Configure `.env`
Update your `.env` file:
```env
STORAGE_MODE=firebase
FIREBASE_SERVICE_ACCOUNT_PATH=./firebase-service-account.json
FIREBASE_DATABASE_URL=https://your-project-id-default-rtdb.firebaseio.com
```

### Enable Real Gemini or OpenAI Key on Backend (Optional)
Add **either** a Gemini key or an OpenAI key in `.env` (never put API keys inside `public/` files):
```env
AI_PROVIDER=gemini
GEMINI_API_KEY=your_gemini_api_key_here
```
Restart `npm start`. The server startup log will confirm:
- `Storage Mode : firebase`
- `AI Engine    : gemini`
