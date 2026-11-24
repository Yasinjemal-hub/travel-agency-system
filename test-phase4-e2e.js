const http = require('http');

async function request(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          const json = data ? JSON.parse(data) : {};
          resolve({ status: res.statusCode, headers: res.headers, body: json });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, body: data });
        }
      });
    });
    req.on('error', reject);
    if (body) {
      req.setHeader('Content-Type', 'application/json');
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function run() {
  const results = {
    telegram: {},
    email: {},
    notifications: {},
    workflows: {},
    security: {},
    performance: {},
  };

  console.log('=== PHASE 4.8 E2E INTEGRATION & AUDIT SUITE ===\n');

  // 1. Health check
  const t0 = Date.now();
  const health = await request({ hostname: 'localhost', port: 3000, path: '/api/v1/health', method: 'GET' });
  results.performance.healthCheckLatencyMs = Date.now() - t0;
  console.log(`[Health] Status: ${health.body.status}, Latency: ${results.performance.healthCheckLatencyMs}ms`);

  // 2. Authentication of all roles
  console.log('\n--- 1. Authenticating Roles ---');
  const loginAdmin = await request(
    { hostname: 'localhost', port: 3000, path: '/api/v1/auth/login', method: 'POST' },
    { email: 'admin@travelagency.et', password: 'Admin1234!' }
  );
  const adminToken = loginAdmin.body.accessToken;
  console.log(`Admin login: ${loginAdmin.status === 200 ? 'SUCCESS' : 'FAILED'}`);

  const loginSales = await request(
    { hostname: 'localhost', port: 3000, path: '/api/v1/auth/login', method: 'POST' },
    { email: 'agent.sales@travelagency.et', password: 'ChangeMe123!' }
  );
  const salesToken = loginSales.body.accessToken;
  console.log(`Sales agent login: ${loginSales.status === 200 ? 'SUCCESS' : 'FAILED'}`);

  const loginSupport = await request(
    { hostname: 'localhost', port: 3000, path: '/api/v1/auth/login', method: 'POST' },
    { email: 'agent.support@travelagency.et', password: 'ChangeMe123!' }
  );
  const supportToken = loginSupport.body.accessToken;
  console.log(`Support agent login: ${loginSupport.status === 200 ? 'SUCCESS' : 'FAILED'}`);

  const loginFinance = await request(
    { hostname: 'localhost', port: 3000, path: '/api/v1/auth/login', method: 'POST' },
    { email: 'finance@travelagency.et', password: 'ChangeMe123!' }
  );
  const financeToken = loginFinance.body.accessToken;
  console.log(`Finance officer login: ${loginFinance.status === 200 ? 'SUCCESS' : 'FAILED'}`);

  const adminHeaders = { Authorization: `Bearer ${adminToken}` };
  const salesHeaders = { Authorization: `Bearer ${salesToken}` };
  const supportHeaders = { Authorization: `Bearer ${supportToken}` };

  // 3. Security Audit Checks
  console.log('\n--- 2. Security Audit & Boundary Checks ---');
  // Telegram webhook without secret -> must return 403
  const badWebhook = await request(
    { hostname: 'localhost', port: 3000, path: '/api/v1/integrations/telegram/webhook', method: 'POST' },
    { update_id: 12345 }
  );
  results.security.webhookForbiddenWithoutSecret = badWebhook.status === 403;
  console.log(`Webhook without secret returns 403: ${results.security.webhookForbiddenWithoutSecret} (status ${badWebhook.status})`);

  // RBAC: Sales Agent trying to access integrations admin endpoints -> must return 403
  const salesIntegrations = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/v1/integrations/reminders/status',
    method: 'GET',
    headers: salesHeaders,
  });
  results.security.salesDeniedIntegrationsAccess = salesIntegrations.status === 403;
  console.log(`Sales agent denied INTEGRATIONS endpoint: ${results.security.salesDeniedIntegrationsAccess} (status ${salesIntegrations.status})`);

  // 4. Workflow A: Customer Creation & Notification
  console.log('\n--- 3. Workflow A: Customer Creation ---');
  const uniquePhone = `+25191${Math.floor(100000 + Math.random() * 900000)}`;
  const uniqueEmail = `test.e2e.${Date.now()}@travelagency.et`;
  const tCust = Date.now();
  const custRes = await request(
    { hostname: 'localhost', port: 3000, path: '/api/v1/customers', method: 'POST', headers: adminHeaders },
    { fullName: 'Abebe Bikila E2E', email: uniqueEmail, phone: uniquePhone }
  );
  results.performance.customerCreateLatencyMs = Date.now() - tCust;
  const customerId = custRes.body.id;
  results.workflows.customerCreated = !!customerId;
  console.log(`Customer created: ID ${customerId}, Latency: ${results.performance.customerCreateLatencyMs}ms`);

  // Set password on customer for portal login
  const { PrismaClient } = require('@prisma/client');
  const bcrypt = require('bcrypt');
  const prisma = new PrismaClient();
  const passHash = await bcrypt.hash('Customer123!', 10);
  await prisma.customer.update({
    where: { id: customerId },
    data: { passwordHash: passHash, emailNormalized: uniqueEmail.toLowerCase().trim() },
  });

  // 5. Workflow B: Inquiry & Assignment & Follow-up
  console.log('\n--- 4. Workflow B: Inquiry Lifecycle ---');
  const inqRes = await request(
    { hostname: 'localhost', port: 3000, path: '/api/v1/inquiries', method: 'POST', headers: adminHeaders },
    { customerId, tripType: 'RETURN', origin: 'ADD', destination: 'DXB', travelDate: '2026-12-20', returnDate: '2027-01-05', channel: 'phone', notes: 'E2E Inquiry Test' }
  );
  const inquiryId = inqRes.body.id;
  results.workflows.inquiryCreated = !!inquiryId;
  console.log(`Inquiry created: ID ${inquiryId}, Reference: ${inqRes.body.reference}`);

  // Reschedule follow-up
  const futureFollowUp = new Date(Date.now() + 86400000 * 2).toISOString();
  const reschedRes = await request(
    { hostname: 'localhost', port: 3000, path: `/api/v1/integrations/reminders/inquiries/${inquiryId}/reschedule-follow-up`, method: 'PATCH', headers: adminHeaders },
    { nextFollowUpAt: futureFollowUp, reason: 'Follow-up requested by client' }
  );
  results.workflows.inquiryRescheduled = reschedRes.status === 200;
  console.log(`Follow-up rescheduled: ${results.workflows.inquiryRescheduled} (status ${reschedRes.status})`);

  // 6. Workflow C: Sales Creation
  console.log('\n--- 5. Workflow C: Sales Lifecycle ---');
  // Get sales agent user id
  const salesUser = await prisma.user.findFirst({ where: { role: 'SALES_AGENT', isActive: true } });
  const tSale = Date.now();
  const saleRes = await request(
    { hostname: 'localhost', port: 3000, path: '/api/v1/sales', method: 'POST', headers: adminHeaders },
    {
      customerId,
      salesAgentId: salesUser.id,
      pnr: `PNR${Math.floor(100 + Math.random() * 900)}`,
      currency: 'ETB',
      subtotal: 25000.0,
      saleDate: '2026-11-24',
      paymentDueDate: '2026-11-27',
      segments: [{ origin: 'ADD', destination: 'DXB', airline: 'ET', flightNo: 'ET 600', travelClass: 'ECONOMY', departAt: '2026-12-20T10:00:00Z', arriveAt: '2026-12-20T15:00:00Z' }],
    }
  );
  results.performance.saleCreateLatencyMs = Date.now() - tSale;
  const saleId = saleRes.body.id;
  results.workflows.saleCreated = !!saleId;
  console.log(`Sale created: ID ${saleId}, Reference: ${saleRes.body.reference}, Latency: ${results.performance.saleCreateLatencyMs}ms`);

  // 7. Workflow D: Payment Lifecycle & Balance Calculation
  console.log('\n--- 6. Workflow D: Payment Lifecycle & Financial Ledger ---');
  const payRes = await request(
    { hostname: 'localhost', port: 3000, path: `/api/v1/sales/${saleId}/payments`, method: 'POST', headers: adminHeaders },
    { amount: 25000.0, currency: 'ETB', method: 'MOBILE_MONEY', channel: 'Telebirr', transactionReference: `TEL-${Date.now()}` }
  );
  const paymentId = payRes.body.id;
  console.log(`Payment recorded: ID ${paymentId}, Status: ${payRes.body.status}`);

  // Confirm payment as Finance Officer
  const confirmRes = await request(
    { hostname: 'localhost', port: 3000, path: `/api/v1/payments/${paymentId}/status`, method: 'PATCH', headers: { Authorization: `Bearer ${financeToken}` } },
    { status: 'CONFIRMED' }
  );
  results.workflows.paymentConfirmed = confirmRes.body.status === 'CONFIRMED';
  console.log(`Payment confirmed: ${results.workflows.paymentConfirmed} (Status: ${confirmRes.body.status})`);

  // Verify ledger balance is now 0.00
  const updatedSale = await request({ hostname: 'localhost', port: 3000, path: `/api/v1/sales/${saleId}`, method: 'GET', headers: adminHeaders });
  console.log(`Sale balance verification: Effective Paid: ${updatedSale.body.paidAmount}, Amount Due: ${updatedSale.body.amountDue}`);

  // 8. Workflow E: Customer Support Case Lifecycle & Privacy Verification
  console.log('\n--- 7. Workflow E: Support Case Lifecycle & Privacy ---');
  // Customer portal login
  const portalLogin = await request(
    { hostname: 'localhost', port: 3000, path: '/api/v1/portal/auth/login', method: 'POST' },
    { email: uniqueEmail, password: 'Customer123!' }
  );
  const customerToken = portalLogin.body.accessToken;
  const custHeaders = { Authorization: `Bearer ${customerToken}` };
  console.log(`Customer portal login: ${portalLogin.status === 200 ? 'SUCCESS' : 'FAILED'}`);

  // Customer creates support case
  const portalCaseRes = await request(
    { hostname: 'localhost', port: 3000, path: '/api/v1/portal/support-cases', method: 'POST', headers: custHeaders },
    { subject: 'Baggage allowance inquiry for Dubai flight', description: 'Can I carry 2 bags of 23kg each?', saleId, priority: 'MEDIUM' }
  );
  const caseId = portalCaseRes.body.id;
  results.workflows.supportCaseCreated = !!caseId;
  console.log(`Support case created via portal: ID ${caseId}, CaseNumber: ${portalCaseRes.body.caseNumber}`);

  // Staff assigns case
  const supportUser = await prisma.user.findFirst({ where: { role: 'SUPPORT_AGENT', isActive: true } });
  const assignRes = await request(
    { hostname: 'localhost', port: 3000, path: `/api/v1/support-cases/${caseId}/assign`, method: 'PATCH', headers: adminHeaders },
    { assignedTo: supportUser.id }
  );
  results.workflows.supportCaseAssigned = assignRes.body.assignedTo === supportUser.id;
  console.log(`Support case assigned to staff: ${results.workflows.supportCaseAssigned}`);

  // Staff adds INTERNAL note (isInternal: true)
  const internalNoteRes = await request(
    { hostname: 'localhost', port: 3000, path: `/api/v1/support-cases/${caseId}/notes`, method: 'POST', headers: supportHeaders },
    { body: 'INTERNAL ONLY: Passenger booked Economy Promo. Airline allows 2x23kg for Ethiopian ShebaMiles Silver.', isInternal: true }
  );
  console.log(`Staff added internal note: ID ${internalNoteRes.body.id}`);

  // Customer views case via portal -> MUST NOT SEE internal note!
  const custView1 = await request(
    { hostname: 'localhost', port: 3000, path: `/api/v1/portal/support-cases/${caseId}`, method: 'GET', headers: custHeaders }
  );
  const internalNoteExposed = custView1.body.messages && custView1.body.messages.some((m) => m.body.includes('INTERNAL ONLY'));
  results.security.internalNotePrivacyPreserved = !internalNoteExposed;
  console.log(`Internal note strictly hidden from customer: ${results.security.internalNotePrivacyPreserved}`);

  // Staff adds PUBLIC response (isInternal: false)
  const publicRespRes = await request(
    { hostname: 'localhost', port: 3000, path: `/api/v1/support-cases/${caseId}/notes`, method: 'POST', headers: supportHeaders },
    { body: 'Dear Abebe, your ticket includes 2 checked bags up to 23kg each. Safe travels!', isInternal: false }
  );
  console.log(`Staff added public response: ID ${publicRespRes.body.id}`);

  // Customer views case again -> MUST SEE public response!
  const custView2 = await request(
    { hostname: 'localhost', port: 3000, path: `/api/v1/portal/support-cases/${caseId}`, method: 'GET', headers: custHeaders }
  );
  const publicResponseDelivered = custView2.body.messages && custView2.body.messages.some((m) => m.body.includes('2 checked bags'));
  results.workflows.publicResponseDelivered = !!publicResponseDelivered;
  console.log(`Public response visible to customer in portal: ${results.workflows.publicResponseDelivered}`);

  // Customer replies to case
  const custReplyRes = await request(
    { hostname: 'localhost', port: 3000, path: `/api/v1/portal/support-cases/${caseId}/reply`, method: 'POST', headers: custHeaders },
    { body: 'Thank you very much for the prompt clarification!' }
  );
  results.workflows.customerReplied = custReplyRes.status === 201;
  console.log(`Customer replied to support case: ${results.workflows.customerReplied}`);

  // Staff resolves case
  const resolveRes = await request(
    { hostname: 'localhost', port: 3000, path: `/api/v1/support-cases/${caseId}/status`, method: 'PATCH', headers: supportHeaders },
    { status: 'RESOLVED', resolution: 'Confirmed baggage allowance rules and notified passenger.' }
  );
  results.workflows.supportCaseResolved = resolveRes.body.status === 'RESOLVED';
  console.log(`Support case resolved: ${results.workflows.supportCaseResolved}, Resolution time recorded: ${!!resolveRes.body.resolvedAt}`);

  // 9. Background Jobs, Scheduler & SLA Status
  console.log('\n--- 8. Background Jobs & Operational Dashboard ---');
  const tReminders = Date.now();
  const reminderStatus = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/v1/integrations/reminders/status',
    method: 'GET',
    headers: adminHeaders,
  });
  results.performance.statusDashboardLatencyMs = Date.now() - tReminders;
  console.log(`Scheduler Status: ${reminderStatus.body.status}, Timezone: ${reminderStatus.body.timezone}`);
  console.log(`Working Hours Window: ${reminderStatus.body.workingHours.start} - ${reminderStatus.body.workingHours.end}, Currently within window: ${reminderStatus.body.workingHours.isWithinWindow}`);
  console.log(`Inquiry Metrics: due: ${reminderStatus.body.inquiries.dueForFollowUp}, overdue SLA: ${reminderStatus.body.inquiries.overdueSla}`);
  console.log(`Support Metrics: unassigned: ${reminderStatus.body.supportCases?.unassigned ?? 0}, overdue SLA: ${reminderStatus.body.supportCases?.overdueSla ?? 0}`);

  // Trigger manual evaluator run
  const runAll = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/v1/integrations/reminders/run-all',
    method: 'POST',
    headers: adminHeaders,
  });
  console.log(`Manual Run-All: upcoming scheduled: ${runAll.body.upcomingPayments?.scheduled}, overdue scheduled: ${runAll.body.overduePayments?.scheduled}, inquiries checked: ${runAll.body.inquiries?.checked}`);

  // Trigger periodic cleanup
  const cleanup = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/v1/integrations/reminders/run-cleanup',
    method: 'POST',
    headers: adminHeaders,
  });
  console.log(`Periodic Cleanup: cleaned customer tokens: ${cleanup.body.cleanedCustomerTokens}, cleaned staff tokens: ${cleanup.body.cleanedStaffTokens}`);

  // Close prisma
  await prisma.$disconnect();

  console.log('\n=== FINAL VERIFICATION SUMMARY ===');
  console.log(JSON.stringify(results, null, 2));
}

run().catch((err) => {
  console.error('E2E TEST ERROR:', err);
  process.exit(1);
});
