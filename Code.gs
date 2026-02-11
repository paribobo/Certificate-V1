
/**
 * HR DIGITAL DATABASE SCRIPT
 * ระบบจัดการฐานข้อมูลหนังสือรับรองออนไลน์ (Google Sheets Version)
 * คณะแพทยศาสตร์ มหาวิทยาลัยนเรศวร
 */

const SHEET_NAME = "Certificates";

/**
 * ฟังก์ชันหลักเมื่อมีการเรียก Web App (GET)
 */
function doGet(e) {
  return HtmlService.createHtmlOutput("HR Digital API is Running")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * ฟังก์ชันหลักเมื่อมีการส่งข้อมูลมาที่ Web App (POST)
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000); // ป้องกันข้อมูลชนกัน
    
    if (!e.postData || !e.postData.contents) {
      throw new Error("No data received");
    }

    const params = JSON.parse(e.postData.contents);
    const action = params.action;
    const data = params.data;
    let result;

    switch (action) {
      case 'getRequests':
        result = getRequests();
        break;
      case 'saveRequestServer':
        result = saveRequestServer(data);
        break;
      case 'updateRequestStatusServer':
        result = updateRequestStatusServer(data.id, data.status);
        break;
      case 'updateReceivingServer':
        result = updateReceivingServer(data.id, data.sign);
        break;
      case 'deleteRequestServer':
        result = deleteRequestServer(data);
        break;
      case 'sendEmailNotification':
        result = sendEmailNotification(data);
        break;
      default:
        result = { error: 'Unknown action' };
    }

    return ContentService.createTextOutput(JSON.stringify(result))
      .setMimeType(ContentService.MimeType.JSON);
      
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ error: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

/**
 * ดึงแผ่นงานหรือสร้างใหม่หากยังไม่มี
 */
function getSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    const headers = [
      "id", "fullName", "email", "selectedTypes", "submissionSign", 
      "submissionDate", "receivingSign", "receivingDate", 
      "internalPhone", "mobilePhone", "status", "targetCountry", "lastEmailStatus"
    ];
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setBackground("#0f172a").setFontColor("#ffffff").setFontWeight("bold");
  }
  return sheet;
}

/**
 * ดึงรายการทั้งหมด
 */
function getRequests() {
  const sheet = getSheet();
  const values = sheet.getDataRange().getValues();
  if (values.length <= 1) return [];
  
  const headers = values[0];
  return values.slice(1).map(row => {
    const obj = {};
    headers.forEach((h, i) => {
      let val = row[i];
      if (h === 'selectedTypes' && typeof val === 'string' && val.startsWith('[')) {
        try { val = JSON.parse(val); } catch(e) { val = [val]; }
      }
      obj[h] = val;
    });
    return obj;
  });
}

/**
 * บันทึกคำขอใหม่
 */
function saveRequestServer(requestData) {
  const sheet = getSheet();
  const lastRow = sheet.getLastRow();
  let nextId = 1001;
  
  if (lastRow > 1) {
    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues().flat();
    nextId = Math.max(...ids.map(Number)) + 1;
  }
  
  const timestamp = new Date().toLocaleString('th-TH');
  const row = [
    nextId,
    requestData.fullName,
    requestData.email,
    JSON.stringify(requestData.selectedTypes),
    requestData.submissionSign,
    timestamp,
    "", // receivingSign
    "", // receivingDate
    requestData.internalPhone,
    requestData.mobilePhone,
    "อยู่ทีงานทรัพยากรบุคคล",
    requestData.targetCountry || "",
    "ยังไม่ได้ส่ง"
  ];
  
  sheet.appendRow(row);
  return nextId;
}

/**
 * อัปเดตสถานะเอกสาร
 */
function updateRequestStatusServer(id, status) {
  const sheet = getSheet();
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] == id) {
      sheet.getRange(i + 1, 11).setValue(status);
      
      // ส่งเมลอัตโนมัติหากสถานะคือเรียบร้อยแล้ว หรือกลับมาจากหน่วยงาน
      if (status.includes("เรียบร้อย") || status.includes("กลับจาก")) {
        sendEmailNotification(id);
      }
      return { success: true, status: status };
    }
  }
  return { success: false, error: "ID not found" };
}

/**
 * ลงนามรับเอกสาร
 */
function updateReceivingServer(id, sign) {
  const sheet = getSheet();
  const data = sheet.getDataRange().getValues();
  const date = new Date().toLocaleString('th-TH');
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] == id) {
      sheet.getRange(i + 1, 7).setValue(sign);
      sheet.getRange(i + 1, 8).setValue(date);
      sheet.getRange(i + 1, 11).setValue("ดำเนินการเรียบร้อยแล้ว");
      return { success: true, sign, date };
    }
  }
  return { success: false, error: "ID not found" };
}

/**
 * ลบคำขอ
 */
function deleteRequestServer(id) {
  const sheet = getSheet();
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] == id) {
      sheet.deleteRow(i + 1);
      return { success: true };
    }
  }
  return { success: false, error: "ID not found" };
}

/**
 * ระบบแจ้งเตือนผ่าน Gmail (ฟังก์ชันที่ได้รับการปรับปรุง)
 */
function sendEmailNotification(requestId) {
  try {
    const sheet = getSheet();
    const data = sheet.getDataRange().getValues();
    const headers = data[0];
    let rowIndex = -1;
    let req = null;

    // ค้นหาแถวที่ตรงกับ ID (ทำการแปลงเป็น String เพื่อการเปรียบเทียบที่แม่นยำ)
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]) === String(requestId)) {
        rowIndex = i + 1;
        req = {};
        headers.forEach((h, j) => req[h] = data[i][j]);
        break;
      }
    }
    
    if (!req) return { success: false, error: "ไม่พบข้อมูลคำขอ ID: " + requestId };
    if (!req.email || req.email.indexOf('@') === -1) return { success: false, error: "ไม่พบอีเมลที่ถูกต้อง" };

    const subject = `[HR DIGITAL] แจ้งสถานะเอกสารของคุณ #${req.id}`;
    const htmlBody = `
      <div style="font-family: 'Sarabun', sans-serif; max-width: 600px; border: 1px solid #e2e8f0; border-radius: 20px; padding: 40px; color: #1e293b; background-color: #ffffff;">
        <h2 style="color: #4f46e5; margin-bottom: 20px;">แจ้งอัปเดตสถานะเอกสารของคุณ</h2>
        <p>เรียนคุณ <b>${req.fullName}</b>,</p>
        <p>เจ้าหน้าที่งานทรัพยากรบุคคลได้ทำการปรับปรุงสถานะคำขอเอกสารเลขที่ <b>#${req.id}</b> ดังนี้:</p>
        
        <div style="background-color: #f1f5f9; padding: 25px; border-radius: 15px; margin: 25px 0; border-left: 5px solid #6366f1;">
          <p style="margin: 0; font-size: 14px; color: #64748b; text-transform: uppercase; letter-spacing: 1px; font-weight: bold;">สถานะล่าสุด</p>
          <p style="margin: 10px 0 0 0; font-size: 20px; font-weight: 800; color: #1e293b;">${req.status}</p>
        </div>

        <p style="color: #475569;">หากสถานะขึ้นว่า <b style="color: #059669;">"ดำเนินการเรียบร้อยแล้ว"</b> ท่านสามารถติดต่อรับเอกสารได้ที่งานทรัพยากรบุคคล ในวันและเวลาราชการค่ะ</p>
        
        <div style="margin-top: 30px; padding-top: 20px; border-top: 1px solid #f1f5f9;">
          <p style="font-size: 12px; color: #94a3b8; text-align: center; margin: 0;">
            ระบบ HR DIGITAL คณะแพทยศาสตร์ มหาวิทยาลัยนเรศวร<br>
            <i>ข้อความนี้เป็นการแจ้งเตือนอัตโนมัติ กรุณาอย่าตอบกลับอีเมลนี้</i>
          </p>
        </div>
      </div>
    `;

    // ใช้ GmailApp แทน MailApp เพื่อความเสถียรของ HTML
    GmailApp.sendEmail(req.email, subject, "", {
      htmlBody: htmlBody,
      name: "HR DIGITAL MEDNU"
    });

    const logMsg = "ส่งแล้วเมื่อ " + new Date().toLocaleString('th-TH');
    sheet.getRange(rowIndex, 13).setValue(logMsg);
    
    return { success: true, message: "ส่งเมลสำเร็จแล้ว" };
  } catch (e) {
    console.error("Email Error: " + e.toString());
    return { success: false, error: "เกิดข้อผิดพลาดในการส่ง: " + e.toString() };
  }
}
