/* SOC training portal fixes. Load AFTER the portal's main <script>, before </body>:
   <script src="./soc_fixes.js"></script>                                          */
(function () {
  // 1. Clipping: let the question column scroll.
  const style = document.createElement('style');
  style.textContent = '.questions-card{overflow-y:auto}#rightPaneQuestions.active{flex:1 0 auto}';
  document.head.appendChild(style);

  // 2. Ground truth follows the trial: FP and TN days are benign; TP and FN stay threats.
  isFalsePositiveTrial = function (trial, caseId) {
    const type = String((trial && (trial.alert_type || trial.ground_truth_type)) || '').toUpperCase();
    const id = String(caseId || (trial && trial.trial_id) || '').toUpperCase();
    return type === 'FP' || type === 'TN' || /_(FP|TN)_/.test(id);
  };
  FP_GROUND_TRUTH.explanation = 'No insider threat activity on this day.';

  // Self-check lookup by CERT ID (falls back to the user number, ignoring leading zeros).
  resolveRowGroundTruth = function (row) {
    if (isFalsePositiveTrial(row, row.case_id)) return FP_GROUND_TRUTH;
    const cert = String(row.cert_id || '').trim().toUpperCase();
    const num = String(row.anon_user_id || '').replace(/^user\s*/i, '').trim();
    const all = Object.entries(GROUND_TRUTH_DB);
    const hit = all.find(([, g]) => g.cert_id === cert) ||
                all.find(([k]) => num !== '' && Number(k) === Number(num));
    return hit ? hit[1] : null;
  };

  // 3. Simple training: the same 6 alerts, in the same order, for every participant.
  //    Block 1 = Design A, block 2 = Design B, benign in the middle of each. No NASA-TLX.
  const TRAINING = [
    ['S1_TP_1_', 'S1', 'A', 1], ['BENIGN_TN_1_', 'BENIGN', 'A', 1], ['S3_TP_1_', 'S3', 'A', 1],
    ['S2_TP_1_', 'S2', 'B', 2], ['BENIGN_FP_1_', 'BENIGN', 'B', 2], ['S4_TP_1_', 'S4', 'B', 2]
  ];
  buildQueue = function () {
    return TRAINING.flatMap(([prefix, scenario, design, blockNum]) => {
      const trial = manifestTrials.find(t => t.trial_id.startsWith(prefix));
      if (!trial) return [];
      const slot = { cert_id: trial.cert_id, scenario, design, isBenign: scenario === 'BENIGN' };
      return [{ slot, trial, blockNum, effDesign: design, isLastInBlock: false }];
    });
  };
  Object.values(COHORTS).forEach(c => {
    c.blockOrder = 'A_to_B';
    c.orderCode = 'TRAINING_FIXED';
  });

  // 4. Save progress in this browser and resume after a refresh.
  const key = () => 'soc_training_' + participantInfo.compositeId;
  const signature = () => queue.map(i => i.trial.trial_id).join('|');
  let ready = false;

  function save() {
    if (!ready || !participantInfo) return;
    try {
      localStorage.setItem(key(), JSON.stringify({ signature: signature(), rows: savedRows, tlx: tlxByBlock }));
    } catch (e) {
      alert('Progress could not be saved in this browser. Please tell the researcher.');
    }
  }

  function resume() {
    if (!document.getElementById('screenAlert').classList.contains('active')) return;
    // Clear anything left over from an earlier login in this tab.
    savedRows.length = 0;
    Object.keys(tlxByBlock).forEach(k => delete tlxByBlock[k]);
    document.getElementById('loggedCount').textContent = 0;
    ready = true;

    let old = null;
    try { old = JSON.parse(localStorage.getItem(key())); } catch (e) {}
    if (!old || !old.rows || !old.rows.length) return;

    const usable = old.signature === signature();
    if (!usable || !confirm('Resume your saved session? (Cancel starts over; the old copy is kept.)')) {
      try { localStorage.setItem(key() + '_backup_' + Date.now(), JSON.stringify(old)); } catch (e) {}
      return;
    }
    savedRows.push(...old.rows);
    Object.assign(tlxByBlock, old.tlx);
    currentIndex = savedRows.length;
    document.getElementById('loggedCount').textContent = savedRows.length;

    const last = queue[currentIndex - 1];
    if (last.isLastInBlock && !tlxByBlock[last.blockNum]) openTlxScreen(last.blockNum, last.effDesign);
    else if (currentIndex < queue.length) renderCurrentAlert();
    else openDoneScreen();
  }

  // These run after the portal's own click handlers.
  document.getElementById('btnStartSession').addEventListener('click', resume);
  document.getElementById('btnSaveNext').addEventListener('click', save);
  document.getElementById('btnSaveTlx').addEventListener('click', save);

  // Small bugs: AI reply injection, and inflated verdict_changes.
  const originalAppend = appendAiMessage;
  appendAiMessage = function (role, text, tag) {
    if (tag && tag.includes('Live Assistant')) {
      const d = document.createElement('div');
      d.textContent = text;
      text = d.innerHTML.replace(/\n/g, '<br>');
    }
    originalAppend(role, text, tag);
  };
  document.getElementById('scenarioHypothesis')
    .addEventListener('change', () => { telemetry.verdict_changes -= 1; });
})();
