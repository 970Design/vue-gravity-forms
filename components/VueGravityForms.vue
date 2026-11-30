<script setup>
import { ref, reactive, onMounted, onBeforeUnmount, nextTick, computed } from "vue";
import { load } from 'recaptcha-v3';
import TextField from "./form/TextField.vue";
import PhoneField from "./form/PhoneField.vue";
import TextareaField from "./form/TextareaField.vue";
import SelectField from "./form/SelectField.vue";
import MultiselectField from "./form/MultiselectField.vue";
import RadioField from "./form/RadioField.vue";
import CheckboxField from "./form/CheckboxField.vue";
import DateTimeField from "./form/DateTimeField.vue";
import HiddenField from "./form/HiddenField.vue";
import FileUploadField from "./form/FileUploadField.vue";
import SectionBreakField from "./form/SectionBreakField.vue";
import AddressField from "./form/AddressField.vue";
import ImageChoiceField from "./form/ImageChoiceField.vue";
import NameField from "./form/NameField.vue";
import HtmlField from "./form/HtmlField.vue";
import SignatureField from "./form/SignatureField.vue";

import { useFieldComponents } from './composables/useFieldComponents';
import { useConditionalLogic } from './composables/useConditionalLogic';
import { getGridColumnClass } from './composables/useGridClass';
import { sharedJson, cloneJson } from './composables/useSharedFetch';
import { useChunkedUpload, ChunkedUploadsUnsupportedError } from './composables/useChunkedUpload';

const props = defineProps({
  endpoint: {
    type: String,
    required: true
  },
  formId: {
    type: [String, Number],
    required: true
  },
  apiKey: {
    type: String,
    required: false
  },
  customComponents: {
    type: Object,
    default: () => ({})
  },
  fieldValues: {
    type: Object,
    default: () => ({})
  },
  scrollOnSubmit: {
    type: Boolean,
    default: false
  },
});

let endpoint = props.endpoint;
const formId = props.formId;
const apiKey = props.apiKey;
const form = ref(null);
const formData = ref({});
const loading = ref(false);
const successMessage = ref("");
const errorMessage = ref("");
const fieldErrors = reactive({});
const showForm = ref(true);
const fetching = ref(true);
const confirmationEl = ref(null);

const { fieldComponents } = useFieldComponents(props.customComponents);

const recaptchaConfig = ref({ enabled: false, site_key: '' });
const fetchRecaptchaConfig = async () => {
  try {
    // shared across every form instance on the page (see composables/useSharedFetch.js)
    const data = await sharedJson(`recaptcha:${endpoint}:${apiKey || ''}`, async () => {
      const response = await fetch(`${endpoint}/wp-json/gf-headless/v1/recaptcha/config`, {
        method: 'GET',
        headers: getApiHeaders(),
      });

      if (!response.ok) return null;

      return response.json();
    });

    if (!data) return;

    recaptchaConfig.value = data;
  } catch (error) {
    console.error('Failed to fetch reCAPTCHA config:', error);
  }
};

// Multi-step functionality
const currentPage = ref(1);
const totalPages = ref(1);
const formPages = ref([]);

// All fields (for conditional logic evaluation)
const allFields = computed(() => form.value?.fields || []);

// Validation and normalization of endpoint URL
if (endpoint) {
  try {
    const url = new URL(endpoint);
    endpoint = url.origin;
  } catch (e) {
    console.error('Invalid endpoint URL:', endpoint);
    throw new Error('Invalid endpoint URL');
  }
} else {
  console.error('No endpoint provided');
  throw new Error('No endpoint provided');
}

// Chunked file uploads (see composables/useChunkedUpload.js)
const chunkedUpload = useChunkedUpload({ endpoint, formId, apiKey });
const uploadProgress = ref(null); // 0–100 while files upload before submission, otherwise null
let uploadAbortController = null;

onBeforeUnmount(() => {
  uploadAbortController?.abort();
});

// Create headers for API requests
const getApiHeaders = () => {
  const headers = {
    'Content-Type': 'application/json'
  };

  // Add API key if provided
  if (apiKey) {
    headers['X-API-Key'] = apiKey;
  }

  return headers;
};

// Get headers for form submission (multipart/form-data)
const getSubmissionHeaders = () => {
  const headers = {};

  // Add API key if provided (don't set Content-Type for FormData)
  if (apiKey) {
    headers['X-API-Key'] = apiKey;
  }

  return headers;
};

// Organize fields into pages based on 'page' field type
const organizeFieldsIntoPages = (fields) => {
  const pages = [];
  let currentPageFields = [];
  let currentPageBreak = null;

  fields.forEach(field => {
    if (field.type === 'page') {
      if (currentPageFields.length > 0) {
        pages.push({
          pageNumber: pages.length + 1,
          fields: currentPageFields,
          pageBreak: currentPageBreak
        });
        currentPageFields = [];
      }
      currentPageBreak = field;
    } else {
      currentPageFields.push(field);
    }
  });

  if (currentPageFields.length > 0) {
    pages.push({
      pageNumber: pages.length + 1,
      fields: currentPageFields,
      pageBreak: currentPageBreak
    });
  }

  if (pages.length === 0) {
    pages.push({
      pageNumber: 1,
      fields: [],
      pageBreak: null
    });
  }

  return pages;
};

// Get current page fields (filtered by conditional logic visibility)
const currentPageFields = computed(() => {
  if (formPages.value.length === 0) return [];
  const pageFields = formPages.value[currentPage.value - 1]?.fields || [];

  // Filter fields based on conditional logic
  return pageFields.filter(field => {
    const { isFieldVisible } = useConditionalLogic(field, formData, allFields);
    return isFieldVisible.value;
  });
});

// Get current page break settings
const currentPageBreak = computed(() => {
  if (formPages.value.length === 0) return null;
  return formPages.value[currentPage.value - 1]?.pageBreak || null;
});

// Check if current page is the last page
const isLastPage = computed(() => {
  return currentPage.value === totalPages.value;
});

// Check if current page is the first page
const isFirstPage = computed(() => {
  return currentPage.value === 1;
});

// Get next button text
const nextButtonText = computed(() => {
  if (isLastPage.value) {
    return form.value?.button?.text || 'Submit';
  }

  const pageBreak = currentPageBreak.value;
  if (pageBreak?.nextButton?.text) {
    return pageBreak.nextButton.text;
  }

  return 'Next';
});

// Get previous button text
const previousButtonText = computed(() => {
  const pageBreak = currentPageBreak.value;
  if (pageBreak?.previousButton?.text) {
    return pageBreak.previousButton.text;
  }
  return 'Previous';
});

// Validate current page fields (only validate visible fields)
const validateCurrentPage = () => {
  const pageFields = currentPageFields.value;
  let isValid = true;

  // Clear previous page errors
  Object.keys(fieldErrors).forEach(key => {
    const fieldId = key.replace('input_', '');
    const field = pageFields.find(f => f.id == fieldId);
    if (field) {
      delete fieldErrors[key];
    }
  });

  pageFields.forEach(field => {
    const fieldKey = `input_${field.id}`;
    const fieldValue = formData.value[fieldKey];

    if (field.isRequired) {
      let isEmpty = false;

      if (Array.isArray(fieldValue)) {
        isEmpty = fieldValue.length === 0;
      } else if (typeof fieldValue === 'object' && fieldValue !== null) {
        isEmpty = Object.keys(fieldValue).length === 0 ||
            Object.values(fieldValue).every(val => !val);
      } else {
        isEmpty = !fieldValue || fieldValue.toString().trim() === '';
      }

      if (isEmpty) {
        fieldErrors[field.id] = `${field.label} is required.`;
        isValid = false;
      }
    }
  });

  return isValid;
};

// Navigate to next page
const nextPage = () => {
  if (isLastPage.value) {
    submitForm();
    return;
  }

  if (validateCurrentPage()) {
    currentPage.value++;
    scrollToFormTop();
  } else {
    scrollToFirstError();
  }
};

// Navigate to previous page
const previousPage = () => {
  if (!isFirstPage.value) {
    currentPage.value--;
    scrollToFormTop();
  }
};

// Navigate to specific page
const goToPage = (pageNumber) => {
  if (pageNumber >= 1 && pageNumber <= totalPages.value) {
    if (pageNumber <= currentPage.value) {
      currentPage.value = pageNumber;
      scrollToFormTop();
    }
  }
};

// Scroll to confirmation/success message
const scrollToConfirmation = () => {
  nextTick(() => {
    if (confirmationEl.value) {
      confirmationEl.value.scrollIntoView({ block: 'start' });
    }
  });
};

// Scroll to form top
const scrollToFormTop = () => {
  nextTick(() => {
    const formElement = document.querySelector(`#gform_${formId}`);
    if (formElement) {
      formElement.scrollIntoView({
        behavior: 'smooth',
        block: 'start'
      });
    }
  });
};

// Progress calculation
const progressPercentage = computed(() => {
  return Math.round((currentPage.value / totalPages.value) * 100);
});

// Fetch form schema using the new secure endpoint
const fetchForm = async () => {
  try {
    // Shared across every instance of this form on the page (see
    // composables/useSharedFetch.js). Each instance gets its own copy, since the
    // field objects are mutated during rendering/validation.
    const formResponse = cloneJson(
      await sharedJson(`form:${endpoint}:${formId}:${apiKey || ''}`, async () => {
        const response = await fetch(`${endpoint}/wp-json/gf-headless/v1/forms/${formId}`, {
          method: 'GET',
          headers: getApiHeaders(),
        });

        if (!response.ok) {
          const errorText = await response.text();
          console.error('API Error Response:', errorText);

          let errorData;
          try {
            errorData = JSON.parse(errorText);
          } catch (e) {
            errorData = {message: errorText};
          }

          throw new Error(`HTTP ${response.status}: ${errorData.message || errorText}`);
        }

        return response.json();
      })
    );
    form.value = formResponse;

    // Organize fields into pages
    formPages.value = organizeFieldsIntoPages(form.value.fields);
    totalPages.value = formPages.value.length;

    // Initialize form data
    const initialData = {};
    form.value.fields.forEach(field => {
      if (field.type === 'page' || field.type === 'html') return;

      const fieldKey = `input_${field.id}`;

      if (isCheckboxFieldType(field.type) || isMultiselectFieldType(field.type)) {
        if (field.type === 'consent') {
          initialData[fieldKey] = ''
        } else if (['multi_choice', 'image_choice'].includes(field.type) && !isCheckboxBacked(field)) {
          initialData[fieldKey] = '' // radio-backed: single string
        } else {
          initialData[fieldKey] = [] // checkbox-backed or multiselect: array
        }
      } else if (isFileUploadFieldType(field.type)) {
        initialData[fieldKey] = null;
      } else if (isAddressFieldType(field.type)) {
        initialData[fieldKey] = {};
      } else if (isNameFieldType(field.type) && field.nameFormat !== 'simple') {
        // Initialize as object for complex name format, string for simple
        initialData[fieldKey] = {};
      } else {
        initialData[fieldKey] = "";
      }

      if (field.enableOtherChoice) {
        initialData[`${fieldKey}_other`] = "";
      }
    });
    formData.value = initialData;

    // Apply fieldValues overrides keyed by inputName
    if (props.fieldValues && typeof props.fieldValues === 'object') {
      form.value.fields.forEach(field => {
        if (field.inputName && props.fieldValues[field.inputName] !== undefined) {
          formData.value[`input_${field.id}`] = props.fieldValues[field.inputName];
        }
      });
    }

  } catch (error) {
    console.error('Failed to load form:', error)
    errorMessage.value = `Failed to load form: ${error.message}`
  } finally {
    fetching.value = false
  }
};

// Handle different confirmation types
const handleConfirmation = (response) => {
  const confirmation = form.value.confirmations ? Object.values(form.value.confirmations)[0] : null;

  if (!confirmation) {
    successMessage.value = response.message || "Form submitted successfully!";
    showForm.value = false;
  } else switch (confirmation.type) {
    case 'message':
      successMessage.value = confirmation.message || response.message || "Form submitted successfully!";
      showForm.value = false;
      break;

    case 'redirect':
    case 'page':
      if (confirmation.url) {
        setTimeout(() => {
          window.location.href = confirmation.url;
        }, 500);
      } else {
        successMessage.value = response.message || "Form submitted successfully!";
        showForm.value = false;
      }
      break;

    default:
      successMessage.value = response.message || "Form submitted successfully!";
      showForm.value = false;
  }

  if (props.scrollOnSubmit && successMessage.value) scrollToConfirmation();
};

// Reset form to initial state
const resetForm = () => {
  const resetData = {};
  form.value.fields.forEach(field => {
    if (field.type === 'page') return;

    const fieldKey = `input_${field.id}`;

    if (isCheckboxFieldType(field.type) || isMultiselectFieldType(field.type)) {
      if (field.type === 'consent') {
        resetData[fieldKey] = ''
      } else if (['multi_choice', 'image_choice'].includes(field.type) && !isCheckboxBacked(field)) {
        resetData[fieldKey] = ''
      } else {
        resetData[fieldKey] = []
      }
    } else if (isFileUploadFieldType(field.type)) {
      resetData[fieldKey] = null;
    } else if (isAddressFieldType(field.type)) {
      resetData[fieldKey] = {};
    } else if (isNameFieldType(field.type) && field.nameFormat !== 'simple') {
      resetData[fieldKey] = {};
    } else {
      resetData[fieldKey] = "";
    }

    if (field.enableOtherChoice) {
      resetData[`${fieldKey}_other`] = "";
    }
  });
  formData.value = resetData;

  // Reset file inputs manually
  form.value.fields.forEach(field => {
    if (isFileUploadFieldType(field.type)) {
      const fileInput = document.querySelector(`#input_${formId}_${field.id}`);
      if (fileInput) {
        fileInput.value = '';
      }
    }
  });

  currentPage.value = 1;
};

// Scroll to first error field
const scrollToFirstError = () => {
  nextTick(() => {
    const firstErrorFieldId = Object.keys(fieldErrors).find(key => fieldErrors[key]);

    if (firstErrorFieldId) {
      const fieldElement = document.querySelector(`#field_${formId}_${firstErrorFieldId}`);

      if (fieldElement) {
        fieldElement.scrollIntoView({
          behavior: 'smooth',
          block: 'center'
        });

        const inputElement = fieldElement.querySelector('input, textarea, select');
        if (inputElement) {
          setTimeout(() => {
            inputElement.focus();
          }, 500);
        }
      }
    } else if (errorMessage.value) {
      const formElement = document.querySelector(`#gform_${formId}`);
      if (formElement) {
        formElement.scrollIntoView({
          behavior: 'smooth',
          block: 'start'
        });
      }
    }
  });
};

// All fields visible for submission (considering conditional logic)
const getVisibleSubmissionFields = () => form.value.fields.filter(field => {
  if (field.type === 'page') return false;
  const { isFieldVisible } = useConditionalLogic(field, formData, allFields);
  return isFieldVisible.value;
});

// Upload the selected files of visible file fields in chunks, before the form
// is submitted. Returns:
// - { [fieldId]: uploadId[] } to send in place of the files,
// - null when the plugin predates chunked uploads (files go in the submission itself),
// - false when an upload failed (errors are already set).
const uploadFiles = async () => {
  const uploads = [];

  getVisibleSubmissionFields()
    .filter(field => isFileUploadFieldType(field.type))
    .forEach(field => {
      const value = formData.value[`input_${field.id}`];
      const files = (Array.isArray(value) ? value : [value]).filter(file => file instanceof File);

      files.forEach(file => uploads.push({ field, file }));
    });

  if (!uploads.length) {
    return {};
  }

  const totalBytes = uploads.reduce((sum, { file }) => sum + file.size, 0) || 1;
  const sentBytes = uploads.map(() => 0);
  const uploadedFiles = {};
  let currentField = null;

  uploadAbortController = new AbortController();
  uploadProgress.value = 0;

  try {
    // One file at a time keeps the server's disk and the connection under control.
    for (const [index, { field, file }] of uploads.entries()) {
      currentField = field;
      const uploadId = await chunkedUpload.uploadFile(file, field.id, {
        signal: uploadAbortController.signal,
        onProgress: (bytes) => {
          sentBytes[index] = bytes;
          const sent = sentBytes.reduce((sum, value) => sum + value, 0);
          uploadProgress.value = Math.min(100, Math.round((sent / totalBytes) * 100));
        },
      });

      (uploadedFiles[field.id] ||= []).push(uploadId);
    }

    return uploadedFiles;
  } catch (err) {
    if (err instanceof ChunkedUploadsUnsupportedError) {
      return null;
    }

    if (uploadAbortController?.signal.aborted) {
      return false;
    }

    if (err.fieldMessage && currentField) {
      fieldErrors[currentField.id] = err.fieldMessage;
    }

    errorMessage.value = err.message || 'File upload failed.';

    return false;
  } finally {
    uploadAbortController = null;
    uploadProgress.value = null;
  }
};

// Submit form using the new secure endpoint
// uploadedFiles: { [fieldId]: uploadId[] } from uploadFiles(); file fields listed
// there send their upload IDs instead of the files.
const performFormSubmission = async (recaptchaToken = null, uploadedFiles = null) => {
  loading.value = true;
  errorMessage.value = "";
  successMessage.value = "";
  Object.keys(fieldErrors).forEach(key => delete fieldErrors[key]);

  const fd = new FormData();

  // Append reCAPTCHA token if provided
  if (recaptchaToken) {
    fd.append('recaptcha_token', recaptchaToken);
  }

  const visibleFields = getVisibleSubmissionFields();

  // Handle form data submission
  Object.entries(formData.value).forEach(([fieldKey, fieldValue]) => {
    const fieldId = fieldKey.replace('input_', '');
    const field = form.value.fields.find(f => f.id == fieldId);

    // Skip if field is not visible due to conditional logic
    if (field && !visibleFields.includes(field)) {
      return;
    }

    // Skip "other" fields in this loop (handle separately below)
    if (fieldKey.includes('_other')) {
      return;
    }

    // Handle file uploads FIRST
    if (field && isFileUploadFieldType(field.type)) {
      // Check if this is a multi-file upload field
      const isMultiFile = field.multipleFiles === true || field.multipleFiles === 1;
      const uploadIds = uploadedFiles?.[field.id];

      if (uploadIds) {
        // Already uploaded in chunks: send the upload IDs in place of the files
        if (isMultiFile) {
          uploadIds.forEach(uploadId => fd.append(`${fieldKey}[]`, uploadId));
        } else if (uploadIds.length) {
          fd.append(fieldKey, uploadIds[0]);
        }
      } else if (isMultiFile) {
        // Multi-file upload - append with array notation
        if (Array.isArray(fieldValue) && fieldValue.length > 0) {
          fieldValue.forEach((file, index) => {
            if (file instanceof File) {
              // Append each file with array index notation to mimic HTML file input behavior
              fd.append(`${fieldKey}[${index}]`, file, file.name);
            }
          });
        }
      } else {
        // Single file upload
        if (fieldValue && fieldValue instanceof File) {
          fd.append(fieldKey, fieldValue, fieldValue.name);
        }
      }
      return; // Skip other processing for file fields
    }

    // Handle arrays (checkboxes, multiselect, checkbox-backed image_choice)
    if (Array.isArray(fieldValue)) {
      if (field && (isCheckboxFieldType(field.type) || field.type === 'image_choice') && isCheckboxBacked(field)) {
        fieldValue.forEach(selectedValue => {
          const choiceIndex = field.choices.findIndex(choice => choice.value === selectedValue)
          if (choiceIndex !== -1) {
            fd.append(`input_${fieldId}_${choiceIndex + 1}`, selectedValue)
          }
        })
      } else if (field && isMultiselectFieldType(field.type)) {
        fieldValue.forEach(selectedValue => {
          fd.append(`input_${fieldId}[]`, selectedValue)
        })
      }
    }
    // Handle address and name objects
    else if (typeof fieldValue === 'object' && fieldValue !== null && !Array.isArray(fieldValue)) {
      if (field && isAddressFieldType(field.type)) {
        const addressMapping = {
          street: '1',
          street2: '2',
          city: '3',
          state: '4',
          zip: '5',
          country: '6'
        };

        Object.entries(fieldValue).forEach(([addressKey, addressValue]) => {
          if (addressValue && addressMapping[addressKey]) {
            fd.append(`input_${fieldId}_${addressMapping[addressKey]}`, addressValue);
          }
        });
      } else if (field && isNameFieldType(field.type)) {
        // Handle name format
        if (field.nameFormat === 'simple') {
          fd.append(fieldKey, fieldValue);
        } else {
          // Complex format: object with prefix, first, middle, last, suffix
          // Use underscore (_) to match Address field format
          const nameMapping = {
            prefix: '2',
            first: '3',
            middle: '4',
            last: '6',
            suffix: '8'
          };

          Object.entries(fieldValue).forEach(([nameKey, nameValue]) => {
            if (nameValue && nameMapping[nameKey]) {
              // Use underscore separator: input_10_3 (same as Address field)
              fd.append(`input_${fieldId}_${nameMapping[nameKey]}`, nameValue);
            }
          });
        }
      }
    }
    // Handle simple values (text, textarea, select, radio, etc.)
    else if (fieldValue !== null && fieldValue !== undefined && fieldValue !== '') {
      if (field && field.type === 'consent') {
        fd.append(`input_${fieldId}_1`, fieldValue);
        if (fieldValue === '1') {
          fd.append(`input_${fieldId}_2`, field.checkboxLabel || field.label || '');
        }
      } else {
        fd.append(fieldKey, fieldValue);
      }
    }
  });

  // Handle "other" values for checkboxes and multi-selects
  Object.entries(formData.value).forEach(([fieldKey, fieldValue]) => {
    if (fieldKey.includes('_other') && fieldValue) {
      const fieldId = fieldKey.replace('input_', '').replace('_other', '');
      const field = form.value.fields.find(f => f.id == fieldId);

      // Skip if field is not visible
      if (field && !visibleFields.includes(field)) {
        return;
      }

      fd.append(fieldKey, fieldValue);
    }
  });

  try {
    const response = await fetch(`${endpoint}/wp-json/gf-headless/v1/forms/${formId}/submit`, {
      method: "POST",
      headers: getSubmissionHeaders(),
      body: fd,
    });

    const responseText = await response.text();
    let data;
    try {
      data = JSON.parse(responseText);
    } catch (parseError) {
      console.error('Failed to parse JSON response:', parseError);
      console.error('Response text that failed to parse:', responseText);
      throw new Error(`Invalid JSON response: ${responseText}`);
    }

    if (response.ok) {
      // The server has consumed the chunked uploads
      chunkedUpload.forgetAll();
      resetForm();
      handleConfirmation(data);
    } else {
      // WP_Error responses nest them under `data`; keep the top-level form as a fallback
      const validationMessages = data.data?.validation_messages ?? data.validation_messages;

      if (validationMessages) {
        Object.entries(validationMessages).forEach(([fieldId, message]) => {
          fieldErrors[fieldId] = message;

          // An error on a file field means its upload expired or was rejected,
          // so send the file again on the next attempt
          const value = formData.value[`input_${fieldId}`];
          (Array.isArray(value) ? value : [value])
            .filter(file => file instanceof File)
            .forEach(file => chunkedUpload.forget(file));
        });
      }
      errorMessage.value = data.message || data.error || `HTTP ${response.status}: ${responseText}`;
      if (props.scrollOnSubmit) scrollToFirstError();
    }
  } catch (err) {
    console.error('Submission error:', err);
    errorMessage.value = `Submission failed: ${err.message}`;
  } finally {
    loading.value = false;
  }
};

// Submit form with optional reCAPTCHA verification
const submitForm = async (event) => {
  if (event) {
    event.preventDefault();
  }

  if (loading.value) {
    return;
  }

  if (!validateCurrentPage()) {
    scrollToFirstError();
    return;
  }

  // Upload files first. reCAPTCHA comes after because its token expires after
  // two minutes, which a large upload can easily exceed.
  loading.value = true;
  errorMessage.value = "";
  Object.keys(fieldErrors).forEach(key => delete fieldErrors[key]);

  const uploadedFiles = await uploadFiles();

  if (uploadedFiles === false) {
    loading.value = false;
    scrollToFirstError();
    return;
  }

  if (recaptchaConfig.value.enabled && recaptchaConfig.value.site_key) {
    try {
      const recaptcha = await load(recaptchaConfig.value.site_key);
      const token = await recaptcha.execute('gravityform');

      if (!token) {
        loading.value = false;
        errorMessage.value = 'reCAPTCHA verification failed. Please try again.';
        scrollToFirstError();
        return;
      }

      await performFormSubmission(token, uploadedFiles);
    } catch (error) {
      console.error('reCAPTCHA error:', error);
      loading.value = false;
      errorMessage.value = 'reCAPTCHA verification failed. Please try again.';
      scrollToFirstError();
    }
  } else {
    await performFormSubmission(null, uploadedFiles);
  }
};

// Function to show form again (useful for message confirmations)
const showFormAgain = () => {
  showForm.value = true;
  successMessage.value = "";
  errorMessage.value = "";
  currentPage.value = 1;
};

// Helper functions to check if field type should use the specific component
const isTextFieldType = (fieldType) => {
  return ['text', 'email', 'number', 'website', 'password'].includes(fieldType);
};

const isPhoneFieldType = (fieldType) => {
  return ['phone'].includes(fieldType);
};

const isTextareaFieldType = (fieldType) => {
  return ['textarea', 'post_content'].includes(fieldType);
};

const isSelectFieldType = (fieldType) => {
  return ['select', 'post_category'].includes(fieldType);
};

const isMultiselectFieldType = (fieldType) => {
  return ['multiselect'].includes(fieldType);
};

const isRadioFieldType = (fieldType) => {
  return ['radio'].includes(fieldType);
};

const isCheckboxFieldType = (fieldType) => {
  return ['checkbox', 'multi_choice', 'consent'].includes(fieldType);
};

const isDateTimeFieldType = (fieldType) => {
  return ['date', 'time', 'datetime'].includes(fieldType);
};

const isHiddenFieldType = (fieldType) => {
  return ['hidden'].includes(fieldType);
};

const isFileUploadFieldType = (fieldType) => {
  return ['fileupload'].includes(fieldType);
};

const isSectionBreakFieldType = (fieldType) => {
  return ['section'].includes(fieldType);
};

const isAddressFieldType = (fieldType) => {
  return ['address'].includes(fieldType);
};

const isPageFieldType = (fieldType) => {
  return ['page'].includes(fieldType);
};

const isImageChoiceFieldType = (fieldType) => {
  return ['image_choice'].includes(fieldType);
};

const isNameFieldType = (fieldType) => {
  return ['name'].includes(fieldType);
};

const isHtmlFieldType = (fieldType) => {
  return ['html'].includes(fieldType);
};

const isSignatureFieldType = (fieldType) => {
  return ['signature'].includes(fieldType);
};

const isCheckboxBacked = (field) => field.inputType === 'checkbox';

onMounted(() => {
  if (!endpoint) {
    errorMessage.value = 'API endpoint not configured';
    return;
  }

  fetchRecaptchaConfig();
  fetchForm();
});
</script>

<template>
  <div class="gravity-form" :class="`gform_wrapper gform_wrapper_${formId}`">
    <div v-if="form" :id="`gform_${formId}`" class="gform_anchor" tabindex="-1"></div>

    <div v-if="fetching" class="gform_skeleton">
      <div class="gform_skeleton_field" v-for="n in 3" :key="n">
        <div class="gform_skeleton_label"></div>
        <div class="gform_skeleton_input"></div>
      </div>
    </div>

    <!-- Multi-step Progress Indicator -->
    <div v-if="form && showForm && !fetching && totalPages > 1" class="gform_progress_wrapper">
      <div class="gform_progress_bar">
        <div class="gform_progress_fill" :style="{ width: progressPercentage + '%' }"></div>
      </div>
      <div class="gform_progress_steps">
        <button
            v-for="page in totalPages"
            :key="page"
            type="button"
            @click="goToPage(page)"
            class="gform_progress_step"
            :class="{
              'current': page === currentPage,
              'completed': page < currentPage,
              'accessible': page <= currentPage
            }"
            :disabled="page > currentPage"
        >
          {{ page }}
        </button>
      </div>
      <div class="gform_progress_text">
        Step {{ currentPage }} of {{ totalPages }}
      </div>
    </div>

    <!-- Show form when showForm is true -->
    <form
        v-if="form && showForm && !fetching"
        :id="`gform_${formId}`"
        class="gform_legacy_markup"
        @submit="submitForm"
        method="post"
        enctype="multipart/form-data"
    >
      <div class="gform_heading">
        <h2 class="gform_title">{{ form.title }}</h2>
        <p v-if="form.description" class="gform_description">{{ form.description }}</p>
      </div>

      <div class="gform_body">
        <!-- Current Page Title and Description -->
        <div v-if="totalPages > 1" class="gform_page_header">
          <div v-if="currentPageBreak && currentPageBreak.label" class="gform_page_title_wrapper">
            <h3 class="gform_page_title">{{ currentPageBreak.label }}</h3>
          </div>

          <div
              v-if="currentPageBreak && currentPageBreak.description"
              class="gform_page_description"
              v-html="currentPageBreak.description"
          >
          </div>
        </div>

        <div :id="`gform_fields_${formId}`" class="gform_fields top_label form_sublabel_below description_below">
          <template v-for="field in currentPageFields" :key="field.id">

            <!-- Text Field Component -->
            <TextField
                v-if="isTextFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- Phone Field Component -->
            <PhoneField
                v-else-if="isPhoneFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- Address Field Component -->
            <AddressField
                v-else-if="isAddressFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- Textarea Field Component -->
            <TextareaField
                v-else-if="isTextareaFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- Select Field Component -->
            <SelectField
                v-else-if="isSelectFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- Multi-Select Field Component -->
            <MultiselectField
                v-else-if="isMultiselectFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- Radio Field Component -->
            <RadioField
                v-else-if="isRadioFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :other-value="formData[`input_${field.id}_other`] || ''"
                @update:other-value="formData[`input_${field.id}_other`] = $event"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- Checkbox Field Component -->
            <CheckboxField
                v-else-if="isCheckboxFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :other-value="formData[`input_${field.id}_other`] || ''"
                @update:other-value="formData[`input_${field.id}_other`] = $event"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- DateTime Field Component -->
            <DateTimeField
                v-else-if="isDateTimeFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- Hidden Field Component -->
            <HiddenField
                v-else-if="isHiddenFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- File Upload Field -->
            <FileUploadField
                v-else-if="isFileUploadFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- Signature Field -->
            <SignatureField
                v-else-if="isSignatureFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- Section Break Field -->
            <SectionBreakField
                v-else-if="isSectionBreakFieldType(field.type)"
                :field="field"
                :form-id="formId"
            />

            <!-- Image Choice Field Component -->
            <ImageChoiceField
                v-else-if="isImageChoiceFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :other-value="formData[`input_${field.id}_other`] || ''"
                @update:other-value="formData[`input_${field.id}_other`] = $event"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- Name Field Component -->
            <NameField
                v-else-if="isNameFieldType(field.type)"
                :field="field"
                :form-id="formId"
                v-model="formData[`input_${field.id}`]"
                :error-message="fieldErrors[field.id]"
                :has-error="!!fieldErrors[field.id]"
            />

            <!-- HTML Field Component -->
            <HtmlField
                v-else-if="isHtmlFieldType(field.type)"
                :field="field"
                :form-id="formId"
            />

            <!-- Other field types - fallback with helpful message -->
            <div
                v-else-if="!isPageFieldType(field.type)"
                :id="`field_${formId}_${field.id}`"
                class="gfield"
                :class="[{
                'gfield_error': fieldErrors[field.id],
                'gfield_contains_required': field.isRequired,
                [`gfield_contains_${field.type}`]: true
              }, getGridColumnClass(field)]"
            >
              <label :for="`input_${formId}_${field.id}`" class="gfield_label">
                {{ field.label }}
                <span v-if="field.isRequired" class="gfield_required">
                  <span class="gfield_required_asterisk">*</span>
                </span>
              </label>
              <div class="ginput_container" :class="`ginput_container_${field.type}`">
                <div class="unsupported-field">
                  <strong>Field type "{{ field.type }}" is not yet supported.</strong>
                  <small>Please create a component for this field type or implement it inline.</small>
                  <details style="margin-top: 8px;">
                    <summary>Field data (for development)</summary>
                    <pre>{{ JSON.stringify(field, null, 2) }}</pre>
                  </details>
                </div>
              </div>
              <div v-if="fieldErrors[field.id]" class="gfield_validation_message">
                {{ fieldErrors[field.id] }}
              </div>
            </div>
          </template>
        </div>

      </div>

      <div class="gform_footer top_label">
        <!-- File upload progress (files upload in chunks before the form submits) -->
        <div
            v-if="uploadProgress !== null"
            class="gform_upload_progress"
            role="progressbar"
            aria-label="Uploading files"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-valuenow="uploadProgress"
        >
          <div class="gform_upload_progress_bar">
            <div class="gform_upload_progress_fill" :style="{ width: uploadProgress + '%' }"></div>
          </div>
          <div class="gform_upload_progress_text">Uploading files… {{ uploadProgress }}%</div>
        </div>

        <div class="gform_page_footer">
          <!-- Previous Button -->
          <button
              v-if="totalPages > 1 && !isFirstPage"
              type="button"
              @click="previousPage"
              :id="`gform_previous_button_${formId}`"
              class="gform_previous_button gform_button button"
              :disabled="loading"
          >
            {{ previousButtonText }}
          </button>

          <!-- Next/Submit Button -->
          <button
              v-if="isLastPage"
              type="submit"
              @click="submitForm"
              :id="`gform_submit_button_${formId}`"
              class="gform_submit_button gform_button button"
              :disabled="loading"
          >
            {{ uploadProgress !== null ? 'Uploading...' : (loading ? 'Submitting...' : nextButtonText) }}
          </button>

          <button
              v-else
              type="button"
              @click="nextPage"
              :id="`gform_next_button_${formId}`"
              class="gform_next_button gform_button button"
              :disabled="loading"
          >
            {{ nextButtonText }}
          </button>
        </div>

        <input type="hidden" :value="formId" name="gform_submit" />
        <input type="hidden" :value="formId" :name="'is_submit_'+formId" />
      </div>
    </form>

    <!-- Success/Confirmation Message -->
    <div ref="confirmationEl" v-if="successMessage" class="gform_confirmation_wrapper">
      <div :id="`gform_confirmation_message_${formId}`" class="gform_confirmation_message" v-html="successMessage">
      </div>
      <!-- Add a button to submit another response -->
      <div class="gform_confirmation_actions">
        <button
            type="button"
            @click="showFormAgain"
            class="gform_button button"
        >
          Submit Another Response
        </button>
      </div>
    </div>

    <!-- Error Messages -->
    <div v-if="errorMessage && !Object.keys(fieldErrors).length" class="gform_validation_errors">
      <h2 class="gform_submission_error hide_summary">There was a problem with your submission.</h2>
      <div class="gform_submission_error">{{ errorMessage }}</div>
    </div>
  </div>
</template>

<style>
/* Variables */
:root {
  --gf-primary-color: #204ce5;
  --gf-error-color: #dc3545;
  --gf-success-color: #d4edda;
  --gf-border-color: #ddd;
  --gf-background-color: #fff;
  --gf-disabled-color: #999;
}

/* Base Form Styles */
.gravity-form {
  font-family: inherit;
}

.gform_wrapper {
  max-width: 600px;
  margin: 0 auto;
}

.gform_heading {
  margin-bottom: 1rem;
}

.gform_heading .gform_title {
  font-size: 1.75rem;
  font-weight: 600;
  margin: 0 0 0.5rem 0;
  line-height: 1.2;
}

.gform_heading .gform_description {
  margin: 0 0 1rem 0;
  line-height: 1.4;
}

.gform_body {
  margin-bottom: 1rem;
}

.gform_body .gform_fields {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: repeat(12, 1fr);
  column-gap: 16px;
  row-gap: 16px;
}

/* Field width classes (mirrors Gravity Forms' own gfield--width-* naming) */
.gform_body .gform_fields .gfield {
  grid-column: 1 / -1;
  min-width: 0;
}

.gform_body .gform_fields .gfield--width-full { grid-column: span 12; }
.gform_body .gform_fields .gfield--width-eleven-twelfths { grid-column: span 11; }
.gform_body .gform_fields .gfield--width-five-sixths { grid-column: span 10; }
.gform_body .gform_fields .gfield--width-three-quarter { grid-column: span 9; }
.gform_body .gform_fields .gfield--width-two-thirds { grid-column: span 8; }
.gform_body .gform_fields .gfield--width-seven-twelfths { grid-column: span 7; }
.gform_body .gform_fields .gfield--width-half { grid-column: span 6; }
.gform_body .gform_fields .gfield--width-five-twelfths { grid-column: span 5; }
.gform_body .gform_fields .gfield--width-third { grid-column: span 4; }
.gform_body .gform_fields .gfield--width-quarter { grid-column: span 3; }

@media (max-width: 768px) {
  .gform_body .gform_fields .gfield {
    grid-column: 1 / -1;
  }
}

/* Skeleton (preloader) */
.gform_skeleton {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.gform_skeleton_field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.gform_skeleton_label {
  height: 14px;
  width: 140px;
  border-radius: 4px;
  background: linear-gradient(90deg, #e0e0e0 25%, #f0f0f0 50%, #e0e0e0 75%);
  background-size: 200% 100%;
  animation: skeleton-shimmer 1.4s infinite;
}

.gform_skeleton_input {
  height: 42px;
  width: 100%;
  border-radius: 4px;
  background: linear-gradient(90deg, #e0e0e0 25%, #f0f0f0 50%, #e0e0e0 75%);
  background-size: 200% 100%;
  animation: skeleton-shimmer 1.4s infinite;
}

@keyframes skeleton-shimmer {
  0%   { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

/* Button Styles */
.gform_footer,
.gform_confirmation_actions {
  text-align: center;
  margin-top: 1.25rem;
}

.gform_footer .gform_button,
.gform_confirmation_actions .gform_button {
  background: var(--gf-primary-color);
  color: var(--gf-background-color);
  border: 1px solid var(--gf-primary-color);
  border-radius: 3px;
  padding: 0.75rem 1.5rem;
  cursor: pointer;
  transition: all 0.2s ease;
}

.gform_footer .gform_button:hover:not(:disabled),
.gform_confirmation_actions .gform_button:hover:not(:disabled) {
  opacity: 0.9;
}

.gform_footer .gform_button:disabled,
.gform_confirmation_actions .gform_button:disabled {
  background: var(--gf-disabled-color);
  border-color: var(--gf-disabled-color);
  cursor: not-allowed;
}

/* Messages */
.gform_confirmation_wrapper {
  background: var(--gf-background-color);
  border: 1px solid var(--gf-background-color);
  padding: 1rem;
  border-radius: 3px;
  margin-bottom: 1rem;
}

.gform_confirmation_message {
  padding: 20px;
  background-color: var(--gf-success-color);
}

.gform_validation_errors {
  background: var(--gf-background-color);
  border: 1px solid var(--gf-error-color);
  color: var(--gf-error-color);
  padding: 1rem;
  border-radius: 3px;
  margin-bottom: 1rem;
}

.gform_validation_errors .gform_submission_error {
  font-weight: 600;
}

.hide_summary {
  display: none;
}

/* Field Styles */
.gfield {
  margin: 0 0 1rem 0;
  padding: 0;
  list-style-type: none;
  clear: both;
}

.gfield .gfield_label {
  display: block;
  margin: 0 0 0.25rem 0;
  font-weight: 600;
  cursor: pointer;
}

/* Hidden Label Styles */
.hidden_label > .gfield_label,
.hidden_label > legend.gfield_label,
.hidden_sub_label,
.screen-reader-text {
  position: absolute;
  left: -10000px;
  top: auto;
  width: 1px;
  height: 1px;
  overflow: hidden;
}

.hidden_label > .ginput_container {
  margin-top: 0;
}

/* Consent Field Special Handling */
.hidden_label.gfield_contains_consent .gfield_consent_description {
  position: static;
  left: auto;
  top: auto;
  width: auto;
  height: auto;
  overflow: visible;
  display: block;
}

/* Required Field Indicators */
.gfield_required {
  color: var(--gf-error-color);
}

.gfield_required_asterisk {
  color: var(--gf-error-color);
  margin-left: 0.25rem;
}

/* Input Container Spacing */
.ginput_container {
  margin-top: 0.25rem;
}

/* Validation Message */
.gfield_validation_message {
  color: var(--gf-error-color);
  font-size: 0.875rem;
  font-weight: 600;
  margin-top: 0.25rem;
  line-height: 1.3;
}

/* Field Description */
.gfield_description {
  font-size: 0.875rem;
  line-height: 1.3;
  margin-top: 0.25rem;
}

.gfield_description_above_input {
  margin-bottom: 0.25rem;
  margin-top: 0;
}

/* Error States */
.gfield_error .gfield_label {
  color: var(--gf-error-color);
}

.gfield_error input,
.gfield_error textarea,
.gfield_error select {
  border-color: var(--gf-error-color);
}

.gfield_error input:focus,
.gfield_error textarea:focus,
.gfield_error select:focus {
  border-color: var(--gf-error-color);
  box-shadow: 0 0 0 1px var(--gf-error-color);
}

/* Hidden Fields */
.gfield_visibility_hidden,
.gfield_visibility_administrative {
  display: none;
}

/* Section Break */
.gsection {
  margin: 30px 0;
  padding: 0;
  border: none;
}

.gsection_title {
  font-size: 1.25rem;
  font-weight: 600;
  margin: 0 0 0.5rem 0;
  line-height: 1.3;
}

.gsection_description {
  margin-bottom: 0.75rem;
}

.gsection hr {
  border: none;
  border-top: 1px solid var(--gf-border-color);
  margin: 0 0 0.75rem 0;
}

/* Base Input Styles */
.ginput_container input[type="text"],
.ginput_container input[type="email"],
.ginput_container input[type="tel"],
.ginput_container input[type="url"],
.ginput_container input[type="password"],
.ginput_container input[type="number"],
.ginput_container input[type="date"],
.ginput_container input[type="time"],
.ginput_container textarea,
.ginput_container select {
  width: 100%;
  padding: 0.75rem;
  border: 1px solid var(--gf-border-color);
  border-radius: 3px;
  background-color: var(--gf-background-color);
  font-family: inherit;
  box-sizing: border-box;
  transition: border-color 0.2s ease;
}

.ginput_container input:focus,
.ginput_container textarea:focus,
.ginput_container select:focus {
  border-color: var(--gf-primary-color);
  outline: none;
  box-shadow: 0 0 0 1px var(--gf-primary-color);
}

.ginput_container input:disabled,
.ginput_container textarea:disabled,
.ginput_container select:disabled {
  background-color: var(--gf-background-color);
  color: var(--gf-disabled-color);
  cursor: not-allowed;
}

/* Choice Fields (Radio / Checkbox / Image Choice) — layout classes mirror
   GF 3.0's own gfield--choice-align-* naming (GF_Field::get_field_choice_alignment()).
   Only 'horizontal' has real layout CSS in GF 3.0.3 itself (confirmed
   against its compiled theme CSS and a live preview) — 'columns' is
   currently a no-op in GF core, so it's left inert here too rather than
   inventing behavior GF doesn't have. The legacy gf_list_{n}col classes
   (only ever added for pre-3.0 fields that still carry an explicit
   `displayColumns`) do have real GF CSS, mirrored below. */
.gfield--choice-align-horizontal .gfield_radio,
.gfield--choice-align-horizontal .gfield_checkbox {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  gap: 0.5rem 1.5rem;
}

@media (min-width: 640px) {
  .gf_list_2col:not(.gfield--type-image_choice) .gfield_radio,
  .gf_list_2col:not(.gfield--type-image_choice) .gfield_checkbox {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
  }

  .gf_list_3col:not(.gfield--type-image_choice) .gfield_radio,
  .gf_list_3col:not(.gfield--type-image_choice) .gfield_checkbox {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
  }

  .gf_list_4col:not(.gfield--type-image_choice) .gfield_radio,
  .gf_list_4col:not(.gfield--type-image_choice) .gfield_checkbox {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
  }

  .gf_list_5col:not(.gfield--type-image_choice) .gfield_radio,
  .gf_list_5col:not(.gfield--type-image_choice) .gfield_checkbox {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
  }
}

/* Address Field */
.ginput_container_address {
  display: grid;
  grid-template-columns: 100%;
  gap: 0.75rem 1.5rem;
}

@media (min-width: 768px) {
  .ginput_container_address {
    grid-template-columns: 1fr 1fr;
  }
}

/* Name Field */
.gfield_contains_name .name_complex {
  display: grid;
  grid-template-columns: 100%;
  gap: 0.75rem 1.5rem;
}

@media (min-width: 768px) {
  .gfield_contains_name .name_complex {
    grid-template-columns: 1fr 1fr;
  }
}

@media (min-width: 768px) {
  .gfield_contains_name .name_complex:has(.name_prefix) {
    grid-template-columns: 6.25rem 1fr 1fr;
  }
}

/* Phone Field (International/formatted). The country selector and number
   input each keep their own full border (like an adjacent Bootstrap-style
   input group) rather than a shared wrapper border — a shared border on the
   flex row would stretch to enclose the below-placed sub-labels too, since
   flex items default to align-items:stretch. Matches Gravity Forms core's
   own technique (confirmed via its compiled theme CSS): each control is
   independently bordered, adjoining corners flattened, borders collapsed
   into one line via a -1px margin. */
/* Reset the native browser <fieldset>/<legend> box model — PhoneField.vue
   renders a <fieldset> for the formatted variant (for accessibility, to
   match GF core), and browsers draw their own default border/padding
   around it otherwise, which visually swallows the input row + sub-labels
   into one box. */
fieldset.gfield_contains_phone {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: none;
}

fieldset.gfield_contains_phone > legend.gfield_label {
  padding: 0;
}

.gform-phone {
  position: relative;
}

.gform-phone--loading .gform-phone__country-selector,
.gform-phone--loading .gform-phone__input {
  opacity: 0.6;
}

.gform-phone__input-wrapper {
  display: flex;
  align-items: flex-start;
}

.ginput_country-selector_container {
  flex-shrink: 0;
}

.gform-phone__country-selector {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.375rem;
  height: 34px;
  padding: 0 0.75rem;
  border: 1px solid var(--gf-border-color);
  background-color: var(--gf-background-color);
  font-family: inherit;
  font-size: 1rem;
  cursor: pointer;
}

.gform-phone__country-selector:focus {
  position: relative;
  z-index: 1;
  border-color: var(--gf-primary-color);
  outline: none;
  box-shadow: 0 0 0 1px var(--gf-primary-color);
}

.gform-phone__country-selector:disabled {
  color: var(--gf-disabled-color);
  cursor: not-allowed;
}

.gform-phone__flag-icon {
  font-size: 1.125rem;
  line-height: 1;
}

.gform-phone__dial-code {
  font-size: 0.875rem;
}

.ginput_phone_container {
  flex: 1;
  min-width: 0;
}

.gform-phone__input {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  margin-left: -1px;
  padding: 0 0.75rem;
  border: 1px solid var(--gf-border-color);
  background-color: var(--gf-background-color);
  font-family: inherit;
}

.gform-phone__input:focus {
  position: relative;
  z-index: 1;
  border-color: var(--gf-primary-color);
  outline: none;
  box-shadow: 0 0 0 1px var(--gf-primary-color);
}

.gform-phone__input:disabled {
  color: var(--gf-disabled-color);
  cursor: not-allowed;
}

.gform-field-label--type-sub {
  display: block;
  margin-top: 0.25rem;
  font-size: 0.8125rem;
  color: var(--gf-disabled-color);
}

.gform-phone__dropdown {
  position: absolute;
  z-index: 20;
  top: calc(100% + 0.25rem);
  left: 0;
  width: 100%;
  overflow: hidden;
  background-color: var(--gf-background-color);
  border: 1px solid var(--gf-border-color);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
}

.gform-phone__search-wrapper {
  padding: 0.5rem;
  border-bottom: 1px solid var(--gf-border-color);
}

.gform-phone__search {
  box-sizing: border-box;
  width: 100%;
  padding: 0.5rem;
  border: 1px solid var(--gf-border-color);
  font-family: inherit;
}

.gform-phone__search:focus {
  border-color: var(--gf-primary-color);
  outline: none;
}

.gform-phone__country-list {
  max-height: 16rem;
  overflow-y: auto;
}

.gform-ul-reset {
  margin: 0;
  padding: 0;
  list-style: none;
}

.gform-phone__country-list li button {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  padding: 0.5rem 0.75rem;
  border: none;
  background: none;
  font-family: inherit;
  font-size: 0.9375rem;
  text-align: left;
  cursor: pointer;
}

.gform-phone__country-list li button:hover,
.gform-phone__country-list li[aria-selected="true"] button {
  background-color: rgba(32, 76, 229, 0.08);
}

.gform-phone__country-name {
  flex: 1;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.gform-phone__no-results {
  padding: 0.75rem;
  color: var(--gf-disabled-color);
  font-size: 0.875rem;
}

.gform-phone__aria-live,
.gform-phone__aria-live-search-status {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

/* Textarea Specific Styles */
.ginput_container_textarea textarea {
  resize: vertical;
  min-height: 120px;
  line-height: 1.4;
}

.ginput_container_textarea textarea::placeholder {
  opacity: 0.6;
}

@media (max-width: 767px) {
  .ginput_container_textarea textarea {
    min-height: 100px;
  }
}

/* Character Counter */
.ginput_counter {
  font-size: 0.75rem;
  text-align: right;
  margin-top: 0.25rem;
  opacity: 0.6;
}

.ginput_counter.over_limit {
  color: var(--gf-error-color);
  opacity: 1;
}

/* Select Field Specific Styles */
.ginput_container_select select {
  background-image: url("data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3e%3cpolyline points='6,9 12,15 18,9'%3e%3c/polyline%3e%3c/svg%3e");
  background-repeat: no-repeat;
  background-position: right 12px center;
  background-size: 16px;
  appearance: none;
  padding-right: 2.5rem;
}

.ginput_container_select select[multiple] {
  background-image: none;
  padding-right: 0.75rem;
  min-height: 120px;
}

.ginput_container_select optgroup {
  font-weight: 600;
}

.ginput_container_select optgroup option {
  font-weight: normal;
  padding-left: 1rem;
}

/* Progress Bar */
.gf-progress {
  margin: 20px 0;
  padding: 10px;
  background: var(--gf-background-color);
  border-radius: 4px;
}

.gf-progress-bar {
  width: 100%;
  height: 8px;
  background: var(--gf-border-color);
  border-radius: 4px;
  overflow: hidden;
}

.gf-progress-bar-fill {
  height: 100%;
  background: var(--gf-primary-color);
  transition: width 0.3s ease;
}

.gf-progress-steps {
  display: flex;
  justify-content: space-between;
  margin-top: 10px;
}

.gf-progress-step {
  position: relative;
  flex: 1;
  text-align: center;
  padding: 10px;
  font-size: 14px;
  color: var(--gf-disabled-color);
}

.gf-progress-step.active {
  color: var(--gf-primary-color);
  font-weight: 600;
}

.gf-progress-step.completed {
  color: var(--gf-success-color);
}

/* File Upload */
.ginput_container_fileupload {
  position: relative;
}

.gform_drop_area {
  border: 2px dashed var(--gf-border-color);
  border-radius: 4px;
  padding: 20px;
  text-align: center;
  transition: all 0.3s ease;
  background: var(--gf-background-color);
}

.gform_drop_area.dragover {
  border-color: var(--gf-primary-color);
  background: rgba(32, 76, 229, 0.05);
}

.gform_drop_instructions {
  margin-bottom: 10px;
  color: var(--gf-disabled-color);
}

.gform_drop_area input[type="file"] {
  position: absolute;
  width: 100%;
  height: 100%;
  top: 0;
  left: 0;
  opacity: 0;
  cursor: pointer;
}

.gform_fileupload_rules {
  margin-top: 8px;
  font-size: 12px;
  color: var(--gf-disabled-color);
}

.gform_delete_file {
  color: var(--gf-error-color);
  cursor: pointer;
  margin-left: 8px;
}

/* Signature Field */
.gfield_signature_ui_container {
  width: 100%;
}

.gfield_signature_container {
  position: relative;
  width: 100%;
  box-sizing: border-box;
  overflow: hidden;
}

.gfield_signature_canvas {
  display: block;
  touch-action: none;
  cursor: crosshair;
}

.gfield_signature_canvas:focus-visible,
.gfield_signature_text_input:focus-visible {
  outline: 2px solid var(--gf-primary-color);
  outline-offset: 2px;
}

.gfield_error .gfield_signature_container {
  border-color: var(--gf-error-color) !important;
}

.gfield_signature_container--type {
  display: flex;
  align-items: center;
}

.gform_wrapper .gfield_signature_text_input,
.gfield_signature_text_input {
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0 20px;
  border: 0;
  background: transparent;
  box-shadow: none;
  font-size: 2em;
  box-sizing: border-box;
}

.gfield_signature_text_input::placeholder {
  font-family: inherit;
  font-size: 1rem;
  opacity: 0.6;
}

.gfield_signature_toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}

.gfield_signature_font_options {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.gfield_signature_font_option {
  max-width: 140px;
  padding: 4px 10px;
  overflow: hidden;
  border: 1px solid var(--gf-border-color);
  border-radius: 4px;
  background: var(--gf-background-color);
  font-size: 1.1em;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.gfield_signature_font_option.is-selected {
  border-color: var(--gf-primary-color);
  box-shadow: inset 0 0 0 1px var(--gf-primary-color);
}

.gfield_signature_toolbar_actions {
  display: flex;
  gap: 12px;
  margin-left: auto;
}

.gfield_signature_button {
  padding: 0;
  border: 0;
  background: none;
  color: var(--gf-primary-color);
  font-size: 0.875em;
  text-decoration: underline;
  cursor: pointer;
}

.gfield_signature_button:disabled {
  color: var(--gf-disabled-color);
  text-decoration: none;
  cursor: default;
}

/* Preview Area */
.gform_preview_area {
  margin-top: 15px;
}

.gform_preview_file {
  display: flex;
  align-items: center;
  padding: 8px;
  background: var(--gf-background-color);
  border: 1px solid var(--gf-border-color);
  border-radius: 4px;
  margin-bottom: 8px;
}

.gform_preview_filename {
  flex: 1;
  margin-right: 10px;
}

.gform_preview_progress {
  width: 100px;
  height: 4px;
  background: var(--gf-border-color);
  border-radius: 2px;
  overflow: hidden;
}

.gform_preview_progress-bar {
  height: 100%;
  background: var(--gf-primary-color);
  transition: width 0.3s ease;
}

/* Chunked upload progress (shown above the submit button while files upload) */
.gform_upload_progress {
  margin-bottom: 1rem;
}

.gform_upload_progress_bar {
  height: 6px;
  background: var(--gf-border-color);
  border-radius: 3px;
  overflow: hidden;
}

.gform_upload_progress_fill {
  height: 100%;
  background: var(--gf-primary-color);
  transition: width 0.3s ease;
}

.gform_upload_progress_text {
  margin-top: 0.5rem;
  font-size: 0.875rem;
}

/* Multi-page Navigation */
.gform_page_footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 20px;
  padding-top: 20px;
  border-top: 1px solid var(--gf-border-color);
}

.gform_previous_button,
.gform_next_button {
  background: var(--gf-primary-color);
  color: var(--gf-background-color);
  border: none;
  padding: 10px 20px;
  border-radius: 4px;
  cursor: pointer;
  transition: opacity 0.3s ease;
}

.gform_previous_button:hover,
.gform_next_button:hover {
  opacity: 0.9;
}

.gform_previous_button {
  background: var(--gf-border-color);
}

/* Responsive Design */
@media (max-width: 768px) {
  .gf-progress-steps {
    display: none;
  }

  .gform_page_footer {
    flex-direction: column;
    gap: 10px;
  }

  .gform_previous_button,
  .gform_next_button {
    width: 100%;
  }

  .gform_drop_area {
    padding: 15px;
  }

  .gform_preview_file {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .gform_preview_progress {
    width: 100%;
  }
}
</style>
