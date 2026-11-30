declare module '@970design/vue-gravity-forms' {
    import { DefineComponent } from 'vue'

    // Form field types
    type GravityFormFieldType =
        | 'text' | 'email' | 'number' | 'phone' | 'website' | 'password'
        | 'textarea' | 'post_content'
        | 'select' | 'post_category'
        | 'multiselect'
        | 'radio'
        | 'checkbox' | 'multi_choice' | 'consent'
        | 'date' | 'time' | 'datetime'
        | 'hidden'
        | 'fileupload'
        | 'section'
        | 'page'
        | 'address'
        | 'image_choice'
        | 'name'
        | 'html'
        | 'signature'

    // Field choice type
    interface GravityFormFieldChoice {
        text: string
        value: string
        isSelected?: boolean
    }

    // Field base interface
    interface GravityFormField {
        id: string | number
        type: GravityFormFieldType
        label: string
        description?: string
        isRequired?: boolean
        choices?: GravityFormFieldChoice[]
        defaultValue?: any
        placeholder?: string
        enableOtherChoice?: boolean
        multipleFiles?: boolean
        layoutGridColumnSpan?: number
        cssClass?: string
        checkboxLabel?: string
        content?: string
        nextButton?: {
            text?: string
        }
        previousButton?: {
            text?: string
        }
        // Phone field (type: 'phone') only. `phoneFormat` defaults to
        // 'formatted' when unset (matches Gravity Forms 3.0's own
        // server-side default) — 'standard'/'international' render as a
        // plain text input, 'formatted' renders the international
        // country-selector UI. The remaining properties only apply when
        // `phoneFormat === 'formatted'`.
        phoneFormat?: 'standard' | 'international' | 'formatted'
        defaultCountry?: string
        showCountryCode?: boolean
        countrySublabel?: string
        phoneSublabel?: string
        // Signature field (type: 'signature') only. Defaults match the
        // Gravity Forms Signature Add-On. The field's value is a PNG data
        // URI (with `;background-color:<color>` appended), or '' when empty.
        penSize?: number | string
        penColor?: string
        backgroundColor?: string
        borderColor?: string
        borderStyle?: string
        borderWidth?: number | string
        boxWidth?: number | string
        showFontOptions?: boolean
        defaultFont?: 'script' | 'handwritten' | 'print'
    }

    // Form confirmation interface
    interface GravityFormConfirmation {
        type: 'message' | 'redirect' | 'page'
        message?: string
        url?: string
    }

    // Form interface
    interface GravityForm {
        title: string
        description?: string
        button?: {
            text: string
        }
        fields: GravityFormField[]
        confirmations?: Record<string, GravityFormConfirmation>
    }

    // Component props interface
    interface VueGravityFormsProps {
        endpoint: string
        formId: string | number
        apiKey?: string
        recaptchaKey?: string
        customComponents?: Record<string, any>
        fieldValues?: Record<string, any>
        scrollOnSubmit?: boolean
    }

    // Export component
    export default DefineComponent<VueGravityFormsProps>
}

// Declare child components
declare module '@/components/form/TextField.vue'
declare module '@/components/form/PhoneField.vue'
declare module '@/components/form/TextareaField.vue'
declare module '@/components/form/SelectField.vue'
declare module '@/components/form/MultiselectField.vue'
declare module '@/components/form/RadioField.vue'
declare module '@/components/form/CheckboxField.vue'
declare module '@/components/form/DateTimeField.vue'
declare module '@/components/form/HiddenField.vue'
declare module '@/components/form/FileUploadField.vue'
declare module '@/components/form/SectionBreakField.vue'
declare module '@/components/form/AddressField.vue'
declare module '@/components/form/ImageChoiceField.vue'
declare module '@/components/form/NameField.vue'
declare module '@/components/form/HtmlField.vue'
declare module '@/components/form/SignatureField.vue'
