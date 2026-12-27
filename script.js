import { createClient } from
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const supabase = createClient(
  'https://tbguiikouernqlncxjjj.supabase.co',
  'sb_publishable_WKH_oXHo2Ar6i7229OEidw_ZY0xbqsU'
);

const $ = id => document.getElementById(id);

const modal = $('loginModal');
const form = $('authForm');
const purchaseModal = $('purchaseModal');

const BANK_ID = 'MB';
const ACCOUNT_NUMBER = '0333606983';
const QR_EXPIRY = 5 * 60 * 1000;

let isSignup = false;
let currentUser = null;
let selectedPlan = '';
let selectedPrice = 0;
let selectedPaymentCode = '';
let currentOrderId = null;
let busy = false;
let qrExpiryTimer = null;
let rotatingQr = false;

function formatVnd(amount) {
  return Number(amount).toLocaleString('vi-VN') + 'đ';
}

function setMessage(element, text) {
  if (element) element.textContent = text;
}

function createPaymentCode() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);

  return 'DH' + Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

function createBankQr(price, code) {
  const image = $('bankQr');

  const params = new URLSearchParams({
    amount: String(price),
    addInfo: code
  });

  image.src =
    `https://img.vietqr.io/image/${BANK_ID}-${ACCOUNT_NUMBER}-qr_only.png?${params.toString()}`;

  image.style.display = 'block';
}

function openModal() {
  modal.classList.add('show');
  modal.setAttribute('aria-hidden', 'false');
}

function closeModal() {
  modal.classList.remove('show');
  modal.setAttribute('aria-hidden', 'true');
}

function openPurchaseModal() {
  purchaseModal.classList.add('show');
  purchaseModal.setAttribute('aria-hidden', 'false');
}

function closePurchaseModal() {
  purchaseModal.classList.remove('show');
  purchaseModal.setAttribute('aria-hidden', 'true');
}

function updateModalQrInfo(price, paymentCode) {
  setMessage(
    $('modalQrAmount'),
    `Số tiền cần chuyển: ${formatVnd(price)}`
  );

  setMessage($('transferMemo'), paymentCode);

  createBankQr(price, paymentCode);
}

// QR tự đổi mã sau mỗi 5 phút
function stopQrExpiry() {
  if (qrExpiryTimer) {
    clearTimeout(qrExpiryTimer);
    qrExpiryTimer = null;
  }
}

function startQrExpiry() {
  stopQrExpiry();

  qrExpiryTimer = setTimeout(
    rotatePaymentCode,
    QR_EXPIRY
  );
}

async function rotatePaymentCode() {
  if (!currentOrderId || !currentUser || rotatingQr) return;

  rotatingQr = true;

  try {
    // Kiểm tra đơn hàng hiện tại
    const { data: order, error: checkError } = await supabase
      .from('transactions')
      .select('id, status, payment_code')
      .eq('id', currentOrderId)
      .eq('user_id', currentUser.id)
      .single();

    if (checkError) throw checkError;

    // Không đổi mã nếu đã thanh toán
    if (order.status === 'paid') {
      setMessage(
        $('purchaseMessage'),
        'Đơn hàng đã thanh toán. QR không cần thay đổi.'
      );

      stopQrExpiry();
      await loadTransactions();
      return;
    }

    const newCode = createPaymentCode();

    // Cập nhật mã mới vào đúng đơn hàng cũ
    const { data, error } = await supabase
      .from('transactions')
      .update({
        payment_code: newCode
      })
      .eq('id', currentOrderId)
      .eq('user_id', currentUser.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (error) throw error;

    if (!data) {
      throw new Error(
        'Đơn hàng không còn ở trạng thái chờ thanh toán.'
      );
    }

    // Chỉ cập nhật QR sau khi lưu mã thành công
    selectedPaymentCode = newCode;

    updateModalQrInfo(
      selectedPrice,
      selectedPaymentCode
    );

    setMessage(
      $('purchaseMessage'),
      'QR đã được đổi mã mới. Vui lòng sử dụng mã chuyển khoản mới nhất.'
    );

    await loadTransactions();

    // Tiếp tục chu kỳ 5 phút
    startQrExpiry();

  } catch (error) {
    console.error('QR rotation error:', error);

    setMessage(
      $('purchaseMessage'),
      'Không thể đổi mã QR. Vui lòng thử tải lại hoặc liên hệ hỗ trợ.'
    );

    // Thử lại sau 30 giây
    qrExpiryTimer = setTimeout(
      rotatePaymentCode,
      30000
    );

  } finally {
    rotatingQr = false;
  }
}

function setMode(signup) {
  isSignup = signup;

  $('authTitle').textContent = signup
    ? 'Đăng ký tài khoản'
    : 'Đăng nhập';

  $('authNote').textContent = signup
    ? 'Tạo tài khoản PHT Cluod PC của bạn.'
    : 'Đăng nhập vào hệ thống PHT Cluod PC.';

  $('authSubmit').textContent = signup
    ? 'Tạo tài khoản'
    : 'Đăng nhập';

  $('confirmWrap').hidden = !signup;

  $('switchText').childNodes[0].textContent =
    signup ? 'Đã có tài khoản? ' : 'Chưa có tài khoản? ';

  $('switchMode').textContent =
    signup ? 'Đăng nhập' : 'Đăng ký';

  $('authPassword').value = '';
  $('authConfirm').value = '';

  setMessage($('authMessage'), '');
}

function showEmptyHistory(messageText) {
  const area = $('transactionArea');
  if (!area) return;

  area.replaceChildren();

  const p = document.createElement('p');
  p.className = 'empty-state';
  p.textContent = messageText;

  area.appendChild(p);
}

function createTransactionCard(transaction) {
  const card = document.createElement('article');
  card.className = 'tx-card';

  const details = document.createElement('div');

  const title = document.createElement('strong');
  title.textContent = transaction.plan || 'Cloud PC';

  const date = document.createElement('p');
  date.textContent = transaction.created_at
    ? new Date(transaction.created_at).toLocaleString('vi-VN')
    : '';

  const amount = document.createElement('p');
  amount.textContent = formatVnd(transaction.amount || 0);

  details.append(title, date, amount);

  const status = document.createElement('span');
  const isPaid = transaction.status === 'paid';

  status.className = isPaid ? 'status paid' : 'status';

  status.textContent = isPaid
    ? 'ĐÃ THANH TOÁN'
    : 'ĐANG CHỜ THANH TOÁN';

  card.append(details, status);

  return card;
}

async function loadTransactions() {
  const area = $('transactionArea');

  if (!currentUser || !area) {
    showEmptyHistory('Vui lòng đăng nhập để xem lịch sử.');
    return;
  }

  showEmptyHistory('Đang tải lịch sử giao dịch...');

  const { data, error } = await supabase
    .from('transactions')
    .select('id, plan, amount, status, created_at')
    .eq('user_id', currentUser.id)
    .order('created_at', { ascending: false });

  if (error) {
    showEmptyHistory('Không thể tải lịch sử giao dịch.');
    console.error(error);
    return;
  }

  area.replaceChildren();

  if (!data || data.length === 0) {
    showEmptyHistory('Bạn chưa có giao dịch nào.');
    return;
  }

  const list = document.createElement('div');
  list.className = 'tx-list';

  data.forEach(item => {
    list.appendChild(createTransactionCard(item));
  });

  area.appendChild(list);
}

function updateAccount(user) {
  currentUser = user;

  $('signedArea').hidden = !user;
  form.hidden = !!user;
  $('switchText').hidden = !!user;

  if (user) {
    $('authTitle').textContent = 'Tài khoản của bạn';
    $('authNote').textContent = 'Bạn đã đăng nhập PHT Cluod PC.';
    $('userEmail').textContent = user.email || '';

    loadTransactions();
  } else {
    stopQrExpiry();
    currentOrderId = null;

    setMode(false);

    showEmptyHistory(
      'Vui lòng đăng nhập để xem lịch sử.'
    );
  }
}

// Đăng nhập modal
$('openLogin').addEventListener('click', openModal);
$('heroLogin').addEventListener('click', openModal);
$('closeLogin').addEventListener('click', closeModal);

modal.addEventListener('click', event => {
  if (event.target === modal) closeModal();
});

$('switchMode').addEventListener('click', () => {
  setMode(!isSignup);
});

// Đăng ký và đăng nhập
form.addEventListener('submit', async event => {
  event.preventDefault();

  if (busy) return;

  const email = $('authEmail').value.trim();
  const password = $('authPassword').value;
  const confirmPassword = $('authConfirm').value;

  if (isSignup && password !== confirmPassword) {
    setMessage(
      $('authMessage'),
      'Mật khẩu xác nhận không khớp.'
    );
    return;
  }

  if (password.length < 6) {
    setMessage(
      $('authMessage'),
      'Mật khẩu cần ít nhất 6 ký tự.'
    );
    return;
  }

  busy = true;
  $('authSubmit').disabled = true;

  setMessage($('authMessage'), 'Đang xử lý...');

  try {
    if (isSignup) {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: window.location.origin
        }
      });

      if (error) throw error;

      setMessage(
        $('authMessage'),
        data.session
          ? 'Đăng ký thành công!'
          : 'Đăng ký thành công. Hãy kiểm tra email để xác nhận.'
      );

    } else {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password
      });

      if (error) throw error;

      setMessage($('authMessage'), 'Đăng nhập thành công!');

      form.reset();
      closeModal();
    }

  } catch (error) {
    setMessage(
      $('authMessage'),
      error.message || 'Có lỗi xảy ra.'
    );

  } finally {
    busy = false;
    $('authSubmit').disabled = false;
  }
});

// Đăng xuất
$('logoutBtn').addEventListener('click', async () => {
  const { error } = await supabase.auth.signOut();

  if (error) {
    setMessage($('authMessage'), error.message);
    return;
  }

  stopQrExpiry();
  currentOrderId = null;

  updateAccount(null);
  closeModal();
});

// Bấm thuê ngay: tạo đơn và QR
document.querySelectorAll('.buyBtn').forEach(button => {
  button.addEventListener('click', async () => {
    if (!currentUser) {
      openModal();

      setMessage(
        $('authMessage'),
        'Vui lòng đăng nhập trước khi đặt thuê Cloud PC.'
      );

      return;
    }

    if (busy) return;

    stopQrExpiry();

    selectedPlan = button.dataset.plan;
    selectedPrice = Number(button.dataset.price);

    selectedPaymentCode = createPaymentCode();
    currentOrderId = null;

    busy = true;
    button.disabled = true;

    try {
      const { data, error } = await supabase
        .from('transactions')
        .insert({
          user_id: currentUser.id,
          plan: selectedPlan,
          amount: selectedPrice,
          status: 'pending',
          payment_code: selectedPaymentCode
        })
        .select('id')
        .single();

      if (error) throw error;

      currentOrderId = data.id;

      $('selectedPlan').textContent = selectedPlan;
      $('selectedPrice').textContent = formatVnd(selectedPrice);

      updateModalQrInfo(
        selectedPrice,
        selectedPaymentCode
      );

      setMessage(
        $('purchaseMessage'),
        'Đơn đã tạo. QR sẽ tự đổi mã sau mỗi 5 phút nếu chưa thanh toán.'
      );

      openPurchaseModal();

      startQrExpiry();

      await loadTransactions();

    } catch (error) {
      alert('Không tạo được đơn hàng: ' + error.message);

    } finally {
      busy = false;
      button.disabled = false;
    }
  });
});

$('closePurchase').addEventListener('click', closePurchaseModal);

purchaseModal.addEventListener('click', event => {
  if (event.target === purchaseModal) {
    closePurchaseModal();
  }
});

// Xác nhận đã chuyển khoản
$('confirmPurchase').addEventListener('click', async () => {
  if (!currentOrderId) {
    setMessage(
      $('purchaseMessage'),
      'Chưa có đơn hàng.'
    );
    return;
  }

  setMessage(
    $('purchaseMessage'),
    'Đơn hàng đang chờ SePay xác nhận giao dịch. Vui lòng đợi hệ thống cập nhật.'
  );

  await loadTransactions();
});

// Khôi phục đăng nhập
supabase.auth.onAuthStateChange((event, session) => {
  updateAccount(session?.user || null);
});

async function initialize() {
  const { data, error } = await supabase.auth.getSession();

  if (error) {
    console.error('Session error:', error);
    return;
  }

  updateAccount(data.session?.user || null);
}

initialize();
