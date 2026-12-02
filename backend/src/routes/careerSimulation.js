'use strict';

const express = require('express');
const router = express.Router();
const {
  listSimulations,
  getSimulationByCode,
  saveUserSimulationLog,
  getUserSimulationLog,
} = require('../careerSimulation/simulationStore');
const { requireAuth } = require('../auth/session');

// GET /api/mo-phong-nghe-nghiep - Danh sách các ngành có mô phỏng
router.get('/', (req, res) => {
  try {
    const list = listSimulations();
    res.json({
      success: true,
      data: list,
    });
  } catch (error) {
    console.error('[careerSimulation] Error listing simulations:', error.message);
    res.status(500).json({ error: 'Không thể tải danh sách mô phỏng ngành nghề.' });
  }
});

// GET /api/mo-phong-nghe-nghiep/:majorCode - Lấy chi tiết kịch bản mô phỏng
router.get('/:majorCode', (req, res) => {
  try {
    const { majorCode } = req.params;
    const sim = getSimulationByCode(majorCode);
    if (!sim) {
      return res.status(404).json({ error: 'Không tìm thấy mô phỏng cho ngành này.' });
    }

    let userProgress = null;
    if (req.user && req.user.id) {
      userProgress = getUserSimulationLog(req.user.id, sim.id);
    }

    res.json({
      success: true,
      data: sim,
      userProgress,
    });
  } catch (error) {
    console.error('[careerSimulation] Error getting detail:', error.message);
    res.status(500).json({ error: 'Không thể tải chi tiết mô phỏng.' });
  }
});

// POST /api/mo-phong-nghe-nghiep/:majorCode/submit-round - Kiểm tra kết quả 1 vòng chơi
router.post('/:majorCode/submit-round', (req, res) => {
  try {
    const { majorCode } = req.params;
    const { roundId, submission } = req.body || {};

    const sim = getSimulationByCode(majorCode);
    if (!sim) {
      return res.status(404).json({ error: 'Không tìm thấy kịch bản ngành này.' });
    }

    const rounds = Array.isArray(sim.gameRounds) ? sim.gameRounds : [];
    const round = rounds.find((r) => r.roundId === Number(roundId));
    if (!round) {
      return res.status(404).json({ error: 'Không tìm thấy vòng chơi tương ứng.' });
    }

    const evaluation = evaluateRound(round, submission || {});
    if (!evaluation) {
      return res
        .status(400)
        .json({ error: `Loại vòng chơi "${round.type}" chưa được hỗ trợ.` });
    }

    res.json({
      success: true,
      isSuccess: evaluation.isSuccess,
      feedback: evaluation.feedback,
      expEarned: evaluation.isSuccess ? evaluation.expReward : 0,
      badge: evaluation.isSuccess ? round.badgeAwarded : null,
      linkedCourse: round.linkedCourse,
    });
  } catch (error) {
    console.error('[careerSimulation] Error evaluating round:', error.message);
    res.status(500).json({ error: 'Lỗi kiểm tra vòng chơi mô phỏng.' });
  }
});

// Evaluates one round. Returns null for an unsupported round type so the
// route can answer 400 instead of pretending the answer was wrong.
// Every message prefers the copy stored in the simulation script and only
// falls back to the original automation wording.
function evaluateRound(round, submission) {
  if (round.type === 'troubleshooting') {
    const steps = Array.isArray(round.interactiveSteps) ? round.interactiveSteps : [];
    const requestedStep = submission.stepId
      ? steps.find((step) => step.stepId === submission.stepId && Array.isArray(step.options))
      : null;
    const optionStep =
      requestedStep || steps.find((step) => Array.isArray(step.options) && step.options.length > 0);
    const option = optionStep
      ? optionStep.options.find((item) => item.id === submission.selectedOptionId)
      : null;

    if (!option) {
      return {
        isSuccess: false,
        feedback: round.failFeedback || 'Chưa chọn phương án xử lý. Hãy kiểm tra lại các bước chẩn đoán!',
        expReward: 0,
      };
    }

    return {
      isSuccess: Boolean(option.isCorrect),
      feedback:
        option.feedback ||
        (option.isCorrect
          ? round.successFeedback || 'Xử lý thành công!'
          : round.failFeedback || 'Phương án chưa chính xác, hãy thử lại!'),
      expReward: round.expReward || 0,
    };
  }

  if (round.type === 'logic_sequencer') {
    const sequence = Array.isArray(submission.sequence) ? submission.sequence : [];
    const correct = Array.isArray(round.correctSequence) ? round.correctSequence : [];
    const isMatch =
      sequence.length === correct.length && sequence.every((val, idx) => val === correct[idx]);

    return {
      isSuccess: isMatch,
      feedback: isMatch
        ? round.successFeedback ||
          'Tuyệt vời! Chuỗi logic tuần tự hoàn toàn chính xác. Dây chuyền phân loại 100% không làm rơi vỡ!'
        : round.failFeedback ||
          'Thứ tự logic chưa chuẩn xác, sản phẩm có thể bị kẹt hoặc gạt hụt. Hãy rà soát lại thứ tự điều kiện & hành động!',
      expReward: round.expReward || 0,
    };
  }

  if (round.type === 'pid_tuning') {
    const optimal = round.optimalPID || {};
    const tolerance = Number.isFinite(Number(round.tolerance)) ? Number(round.tolerance) : 35;
    const diff =
      Math.abs(Number(submission.kp) - Number(optimal.kp || 60)) +
      Math.abs(Number(submission.ki) - Number(optimal.ki || 30)) +
      Math.abs(Number(submission.kd) - Number(optimal.kd || 45));
    const isSuccess = Number.isFinite(diff) && diff <= tolerance;

    return {
      isSuccess,
      feedback: isSuccess
        ? round.successFeedback ||
          'Rất ấn tượng! Thuật toán PID đã dập tắt dao động và ổn định nhiệt độ lò ở 200°C chuẩn xác!'
        : round.failFeedback ||
          'Giá trị điều khiển vẫn chưa ổn định. Hãy tăng P để phản ứng nhanh hơn, chỉnh I để khử sai số tĩnh hoặc tăng D để hãm dao động!',
      expReward: round.expReward || 0,
    };
  }

  return null;
}

// POST /api/mo-phong-nghe-nghiep/:majorCode/save-log - Lưu tiến trình hoàn thành game của người dùng
router.post('/:majorCode/save-log', requireAuth, async (req, res) => {
  try {
    const { majorCode } = req.params;
    const { roundsCompleted, score, downtimeSaved, badges, radarStats, reflectionNotes } = req.body || {};

    const sim = getSimulationByCode(majorCode);
    if (!sim) {
      return res.status(404).json({ error: 'Không tìm thấy ngành.' });
    }

    const saved = await saveUserSimulationLog({
      userId: req.user.id,
      simulationId: sim.id,
      roundsCompleted,
      score,
      downtimeSaved,
      badges,
      radarStats,
      reflectionNotes,
    });

    res.json({
      success: true,
      data: saved,
      message: 'Lưu tiến trình mô phỏng thành công!',
    });
  } catch (error) {
    console.error('[careerSimulation] Error saving log:', error.message);
    res.status(500).json({ error: 'Không thể lưu kết quả mô phỏng.' });
  }
});

module.exports = router;
