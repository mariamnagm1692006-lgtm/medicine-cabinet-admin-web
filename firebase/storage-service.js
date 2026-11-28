import { ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-storage.js";
import { storage } from "../js/firebase.js";

export async function uploadAdminPhoto(uid, file) {
  const photoRef = ref(storage, `admins/${uid}/profile`);
  await uploadBytes(photoRef, file, { contentType: file.type });
  return getDownloadURL(photoRef);
}
