import { getDoc, getDocs, collection, doc } from '@firebase/firestore';
import { db, loadCoursesFromFirestore } from './firebase';

export const exportFirestoreToJSON = async () => {
  const collectionsToFetch = ['users', 'courses', 'user_progress', 'submissions', 'instructors', 'proctor_logs'];
  const result: Record<string, any[]> = {};
  for (const colName of collectionsToFetch) {
    try {
      const snap = await getDocs(collection(db, colName));
      result[colName] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (e) {
      result[colName] = [{ error: String(e) }];
    }
  }

  // Keep the legacy catalog in the export while exporting the active course list
  // through the same indexed/per-course loader used by the app.
  try {
    const catalogSnap = await getDoc(doc(db, 'config', 'course_catalog'));
    if (catalogSnap.exists()) {
      const catalog = catalogSnap.data();
      result.course_catalog = [{ id: catalogSnap.id, ...catalog }];
    } else {
      result.course_catalog = [];
    }
  } catch (e) {
    result.course_catalog = [{ error: String(e) }];
  }
  try {
    const indexSnap = await getDoc(doc(db, 'config', 'course_catalog_index'));
    result.course_catalog_index = indexSnap.exists()
      ? [{ id: indexSnap.id, ...indexSnap.data() }]
      : [];
    const activeCourses = await loadCoursesFromFirestore();
    if (activeCourses) result.courses = activeCourses;
  } catch (e) {
    result.course_catalog_index = [{ error: String(e) }];
  }
  const blob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'firestore_export.json'; a.click();
  URL.revokeObjectURL(url);
  return result;
};
