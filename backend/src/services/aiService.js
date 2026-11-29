/**
 * Backend AI Command Understanding Service.
 * Keeps AI API keys securely on the backend (Gemini / OpenAI) and provides
 * a deterministic NLP fallback so voice commands always work even without an API key.
 */
class AIService {
  constructor(config) {
    this.config = config;
  }

  getStatus() {
    const hasGroq = Boolean(this.config.ai.groqApiKey);
    const hasGemini = Boolean(this.config.ai.geminiApiKey);
    const hasOpenAI = Boolean(this.config.ai.openaiApiKey);
    const provider = this.config.ai.provider;

    let activeEngine = 'built-in-nlp';
    if (hasGroq && (provider === 'groq' || provider === 'auto')) {
      activeEngine = 'groq';
    } else if (hasGemini && (provider === 'gemini' || provider === 'auto')) {
      activeEngine = 'gemini';
    } else if (hasOpenAI && (provider === 'openai' || provider === 'auto')) {
      activeEngine = 'openai';
    }

    return {
      activeEngine,
      hasGroqKey: hasGroq,
      hasGeminiKey: hasGemini,
      hasOpenAIKey: hasOpenAI,
    };
  }

  /**
   * Parse a natural-language voice transcript into a structured notice-board command.
   */
  async interpretCommand(transcript, context = { notices: [], activeDisplay: null }) {
    const cleanText = String(transcript || '').trim();
    if (!cleanText) {
      return {
        intent: 'UNKNOWN',
        requiresConfirmation: false,
        assistantReply: 'Please speak or type a command.',
        engineUsed: 'validation',
      };
    }

    const status = this.getStatus();
    if (status.activeEngine === 'groq') {
      try {
        const llmResult = await this._callOpenAICompatible(
          'https://api.groq.com/openai/v1/chat/completions',
          this.config.ai.groqApiKey,
          this.config.ai.groqModel || 'openai/gpt-oss-20b',
          cleanText,
          context
        );
        if (llmResult) return { ...llmResult, engineUsed: 'groq' };
      } catch (err) {
        console.warn('[AI] Groq API failed, using built-in NLP fallback:', err.message);
      }
    } else if (status.activeEngine === 'gemini') {
      try {
        const llmResult = await this._callGemini(cleanText, context);
        if (llmResult) return { ...llmResult, engineUsed: 'gemini' };
      } catch (err) {
        console.warn('[AI] Gemini API failed, using built-in NLP fallback:', err.message);
      }
    } else if (status.activeEngine === 'openai') {
      try {
        const llmResult = await this._callOpenAICompatible(
          'https://api.openai.com/v1/chat/completions',
          this.config.ai.openaiApiKey,
          this.config.ai.openaiModel || 'gpt-4o-mini',
          cleanText,
          context
        );
        if (llmResult) return { ...llmResult, engineUsed: 'openai' };
      } catch (err) {
        console.warn('[AI] OpenAI API failed, using built-in NLP fallback:', err.message);
      }
    }

    return {
      ...this.parseIntentFallback(cleanText, context),
      engineUsed: 'built-in-nlp',
    };
  }

  _buildSystemPrompt(context) {
    const noticeSummaries = (context.notices || []).slice(0, 15).map((n) => ({
      id: n.id,
      title: n.title,
      category: n.category,
      priority: n.priority,
      mediaType: n.mediaType || (n.videoUrl ? 'video' : n.posterUrl ? 'image' : n.audioUrl ? 'audio' : 'text'),
      hasPoster: Boolean(n.posterUrl),
      hasVideo: Boolean(n.videoUrl),
      hasAudio: Boolean(n.audioUrl),
      status: n.status,
      noticeDate: n.noticeDate,
    }));

    return `You are the AI command parser for a College Smart Digital Notice Board controlled by an Admin.
Available notices JSON: ${JSON.stringify(noticeSummaries)}
Current active display: ${JSON.stringify(context.activeDisplay || {})}

Classify the user's voice command into strictly valid JSON (no markdown fences) with these keys:
- "intent": one of ["SHOW_TODAY_NOTICE", "SHOW_EXAM_TIMETABLE", "SHOW_ANNOUNCEMENTS", "PLAY_VIDEO", "PLAY_AUDIO", "CHANGE_NOTICE", "CREATE_NOTICE", "DELETE_NOTICE", "CLEAR_DISPLAY", "CHECK_STATUS", "UNKNOWN"]
- "targetNoticeId": string or null (pick the matching notice ID from Available notices when showing/playing/deleting an existing notice)
- "newTitle": string or null (when user dictates a new/changed notice)
- "newDescription": string or null (when user dictates notice details)
- "category": one of ["general", "exam", "announcement", "event"]
- "priority": one of ["normal", "important", "urgent"]
- "requiresConfirmation": boolean (MUST be true for DELETE_NOTICE!)
- "assistantReply": concise 1-sentence confirmation message for the admin.

Rules:
- "Show today's college notice" -> SHOW_TODAY_NOTICE
- "Display examination timetable" -> SHOW_EXAM_TIMETABLE
- "Show college announcements" -> SHOW_ANNOUNCEMENTS
- "Play video" / "Play campus video" -> PLAY_VIDEO (pick a notice with hasVideo=true)
- "Play audio" / "Play audio announcement" -> PLAY_AUDIO (pick a notice with hasAudio=true)
- "Clear the display" -> CLEAR_DISPLAY
- "Change the notice" without new text -> CHANGE_NOTICE with newTitle=null
- "Change the notice to <text>" or "Publish/Send notice <text>" -> CREATE_NOTICE (or CHANGE_NOTICE) with newTitle & newDescription
- Any delete/remove request -> DELETE_NOTICE with requiresConfirmation=true.`;
  }

  async _callGemini(transcript, context) {
    const { geminiApiKey, geminiModel } = this.config.ai;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      geminiModel
    )}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `${this._buildSystemPrompt(context)}\n\nVoice Command: "${transcript}"`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return null;
    return this._sanitizeLlmJson(JSON.parse(rawText));
  }

  async _callOpenAICompatible(endpoint, apiKey, model, transcript, context) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: this._buildSystemPrompt(context) },
          { role: 'user', content: `Voice Command: "${transcript}"` },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    const rawText = data?.choices?.[0]?.message?.content;
    if (!rawText) return null;
    return this._sanitizeLlmJson(JSON.parse(rawText));
  }

  _sanitizeLlmJson(parsed) {
    const allowedIntents = new Set([
      'SHOW_TODAY_NOTICE',
      'SHOW_EXAM_TIMETABLE',
      'SHOW_ANNOUNCEMENTS',
      'PLAY_VIDEO',
      'PLAY_AUDIO',
      'CHANGE_NOTICE',
      'CREATE_NOTICE',
      'DELETE_NOTICE',
      'CLEAR_DISPLAY',
      'CHECK_STATUS',
      'UNKNOWN',
    ]);
    const intent = allowedIntents.has(parsed.intent) ? parsed.intent : 'UNKNOWN';
    return {
      intent,
      targetNoticeId: parsed.targetNoticeId || null,
      newTitle: parsed.newTitle || null,
      newDescription: parsed.newDescription || null,
      category: parsed.category || 'general',
      priority: parsed.priority || 'normal',
      requiresConfirmation: intent === 'DELETE_NOTICE' ? true : Boolean(parsed.requiresConfirmation),
      assistantReply: String(parsed.assistantReply || 'Command processed.'),
    };
  }

  /**
   * Deterministic NLP command parser used when no external AI key is configured
   * or when running offline on a local campus Wi-Fi network.
   */
  parseIntentFallback(transcript, context = { notices: [], activeDisplay: null }) {
    const lower = transcript.toLowerCase().trim();
    const notices = context.notices || [];
    const activeId = context.activeDisplay?.activeNoticeId || null;

    // 1. Delete notice (ALWAYS requires explicit confirmation)
    if (/\b(delete|remove|erase)\b/.test(lower)) {
      const target = this._findBestMatchingNotice(lower, notices, activeId);
      return {
        intent: 'DELETE_NOTICE',
        targetNoticeId: target ? target.id : null,
        newTitle: null,
        newDescription: null,
        category: target?.category || 'general',
        priority: target?.priority || 'normal',
        requiresConfirmation: true,
        assistantReply: target
          ? `Please confirm deletion of "${target.title}".`
          : 'No matching notice was found to delete.',
      };
    }

    // 2. Clear display
    if (
      /\b(clear|blank|reset|hide|turn off|stop)\b.*\b(display|screen|board|tv|notice)\b/.test(lower) ||
      lower === 'clear' ||
      lower === 'clear display'
    ) {
      return {
        intent: 'CLEAR_DISPLAY',
        targetNoticeId: null,
        newTitle: null,
        newDescription: null,
        category: 'general',
        priority: 'normal',
        requiresConfirmation: false,
        assistantReply: 'Clearing the 32-inch TV display and notifying ESP32.',
      };
    }

    // 3. Create / Change notice with dictated content
    const publishMatch = transcript.match(
      /^(?:change|update|set|send|publish|post|create|add|display)\s+(?:the\s+)?(?:notice|message|announcement)(?:\s+to|\s+as|\s+saying|\s*:\s*)\s+(.+)$/i
    );
    if (publishMatch && publishMatch[1].trim().length > 2) {
      const spokenBody = publishMatch[1].trim();
      const splitMatch = spokenBody.match(/^(?:titled?\s+)?(.+?)\s+(?:saying|with description|description|details|message)\s+(.+)$/i);
      const title = splitMatch ? splitMatch[1].trim() : this._deriveTitle(spokenBody);
      const description = splitMatch ? splitMatch[2].trim() : spokenBody;

      return {
        intent: 'CREATE_NOTICE',
        targetNoticeId: null,
        newTitle: title,
        newDescription: description,
        category: /\bexam|timetable|schedule\b/i.test(spokenBody)
          ? 'exam'
          : /\bannouncement|urgent|important\b/i.test(spokenBody)
          ? 'announcement'
          : 'general',
        priority: /\burgent|emergency\b/i.test(spokenBody)
          ? 'urgent'
          : /\bimportant\b/i.test(spokenBody)
          ? 'important'
          : 'normal',
        requiresConfirmation: false,
        assistantReply: `Publishing new notice "${title}" to the TV display.`,
      };
    }

    // 4. Play Video notice
    if (/\b(video|clip|reel|movie)\b/.test(lower) && /\b(play|show|start|open|display)\b/.test(lower)) {
      const videoNotice = notices.find((n) => Boolean(n.videoUrl));
      return {
        intent: 'PLAY_VIDEO',
        targetNoticeId: videoNotice ? videoNotice.id : null,
        newTitle: null,
        newDescription: null,
        category: videoNotice?.category || 'event',
        priority: videoNotice?.priority || 'normal',
        requiresConfirmation: false,
        assistantReply: videoNotice
          ? `Playing video notice "${videoNotice.title}" on the 32-inch TV.`
          : 'No video notice found yet. Upload a video in Manage Notices first.',
      };
    }

    // 5. Play Audio notice
    if (/\b(audio|sound|song|track|speech|recording)\b/.test(lower) && /\b(play|start|broadcast|announce)\b/.test(lower)) {
      const audioNotice = notices.find((n) => Boolean(n.audioUrl));
      return {
        intent: 'PLAY_AUDIO',
        targetNoticeId: audioNotice ? audioNotice.id : null,
        newTitle: null,
        newDescription: null,
        category: audioNotice?.category || 'announcement',
        priority: audioNotice?.priority || 'important',
        requiresConfirmation: false,
        assistantReply: audioNotice
          ? `Playing audio announcement "${audioNotice.title}" on the TV board.`
          : 'No audio notice found yet. Upload an audio track in Manage Notices first.',
      };
    }

    // 6. Examination timetable
    if (/\b(exam|examination|timetable|time table|schedule)\b/.test(lower)) {
      const examNotice =
        notices.find((n) => n.category === 'exam') ||
        notices.find((n) => /exam|timetable/i.test(`${n.title} ${n.description}`));
      return {
        intent: 'SHOW_EXAM_TIMETABLE',
        targetNoticeId: examNotice ? examNotice.id : null,
        newTitle: null,
        newDescription: null,
        category: 'exam',
        priority: 'urgent',
        requiresConfirmation: false,
        assistantReply: examNotice
          ? `Displaying examination timetable: "${examNotice.title}".`
          : 'No examination timetable notice found in history.',
      };
    }

    // 5. College announcements
    if (/\b(announcement|announcements|important|alert|alerts|circular)\b/.test(lower)) {
      const announcement =
        notices.find((n) => n.category === 'announcement' || n.isAnnouncement) ||
        notices.find((n) => n.priority === 'important' || n.priority === 'urgent');
      return {
        intent: 'SHOW_ANNOUNCEMENTS',
        targetNoticeId: announcement ? announcement.id : null,
        newTitle: null,
        newDescription: null,
        category: 'announcement',
        priority: 'important',
        requiresConfirmation: false,
        assistantReply: announcement
          ? `Showing college announcement: "${announcement.title}".`
          : 'No college announcements found.',
      };
    }

    // 6. Today's college notice
    if (/\b(today|college notice|latest notice|current notice|show notice|main notice)\b/.test(lower)) {
      const todayStr = new Date().toISOString().slice(0, 10);
      const todayNotice =
        notices.find((n) => n.noticeDate === todayStr && n.category === 'general') ||
        notices.find((n) => n.noticeDate === todayStr) ||
        notices[0];
      return {
        intent: 'SHOW_TODAY_NOTICE',
        targetNoticeId: todayNotice ? todayNotice.id : null,
        newTitle: null,
        newDescription: null,
        category: 'general',
        priority: 'normal',
        requiresConfirmation: false,
        assistantReply: todayNotice
          ? `Displaying today's notice: "${todayNotice.title}".`
          : 'No notices available to display.',
      };
    }

    // 7. Generic "Change the notice" / "Next notice" (cycles to next notice in history)
    if (/\b(change|switch|next|rotate|swap)\b.*\b(notice|display|board)\b/.test(lower)) {
      if (!notices.length) {
        return {
          intent: 'CHANGE_NOTICE',
          targetNoticeId: null,
          newTitle: null,
          newDescription: null,
          category: 'general',
          priority: 'normal',
          requiresConfirmation: false,
          assistantReply: 'No notices in history to switch to. Add a notice first.',
        };
      }
      const currentIdx = notices.findIndex((n) => n.id === activeId);
      const nextNotice = notices[(currentIdx + 1) % notices.length];
      return {
        intent: 'CHANGE_NOTICE',
        targetNoticeId: nextNotice.id,
        newTitle: null,
        newDescription: null,
        category: nextNotice.category,
        priority: nextNotice.priority,
        requiresConfirmation: false,
        assistantReply: `Changed TV notice to "${nextNotice.title}".`,
      };
    }

    // 8. Check device status
    if (/\b(status|esp32|device|connection|wifi|online)\b/.test(lower)) {
      return {
        intent: 'CHECK_STATUS',
        targetNoticeId: null,
        newTitle: null,
        newDescription: null,
        category: 'general',
        priority: 'normal',
        requiresConfirmation: false,
        assistantReply: 'Checked ESP32 and TV display connection status.',
      };
    }

    // 9. Match any notice title words directly
    const directMatch = this._findBestMatchingNotice(lower, notices, null);
    if (directMatch && /\b(show|display|open|view)\b/.test(lower)) {
      return {
        intent: 'SHOW_TODAY_NOTICE',
        targetNoticeId: directMatch.id,
        newTitle: null,
        newDescription: null,
        category: directMatch.category,
        priority: directMatch.priority,
        requiresConfirmation: false,
        assistantReply: `Displaying "${directMatch.title}".`,
      };
    }

    return {
      intent: 'UNKNOWN',
      targetNoticeId: null,
      newTitle: null,
      newDescription: null,
      category: 'general',
      priority: 'normal',
      requiresConfirmation: false,
      assistantReply:
        'Command not recognized. Try "Show today\'s college notice", "Display examination timetable", "Change the notice", "Clear the display", or "Show college announcements".',
    };
  }

  _deriveTitle(text) {
    const words = text.split(/\s+/).slice(0, 7).join(' ');
    return words.length < text.length ? `${words}...` : words;
  }

  _findBestMatchingNotice(lowerQuery, notices, fallbackActiveId) {
    if (!notices.length) return null;
    if (/\b(this|current|active)\b/.test(lowerQuery) && fallbackActiveId) {
      return notices.find((n) => n.id === fallbackActiveId) || notices[0];
    }
    if (/\b(exam|timetable)\b/.test(lowerQuery)) {
      const exam = notices.find((n) => n.category === 'exam');
      if (exam) return exam;
    }
    if (/\b(announcement)\b/.test(lowerQuery)) {
      const ann = notices.find((n) => n.category === 'announcement');
      if (ann) return ann;
    }

    const tokens = lowerQuery
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 3 && !['delete', 'remove', 'notice', 'show', 'display', 'please'].includes(t));

    let best = null;
    let bestScore = 0;
    for (const notice of notices) {
      const hay = `${notice.title} ${notice.description}`.toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        if (hay.includes(tok)) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        best = notice;
      }
    }

    if (best) return best;
    return fallbackActiveId
      ? notices.find((n) => n.id === fallbackActiveId) || notices[0]
      : null;
  }
}

module.exports = { AIService };
